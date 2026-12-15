<?php
declare(strict_types=1);

namespace OCA\TimeClock\Controller;

use OCA\TimeClock\Db\Repo;
use OCA\TimeClock\Service\Access;
use OCA\TimeClock\Service\ClockService;
use OCA\TimeClock\Service\LeaveLedger;
use OCA\TimeClock\Service\PayCalc;
use OCA\TimeClock\Service\ReportService;
use OCA\TimeClock\Service\SettingsService;
use OCA\TimeClock\Service\TimeChangeService;
use OCA\TimeClock\Service\TimeOffService;
use OCA\TimeClock\Service\UserError;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;

class ApiController extends BaseController {
	public function __construct(
		string $appName,
		IRequest $request,
		?string $userId,
		Access $access,
		Repo $repo,
		SettingsService $settings,
		private ClockService $clock,
		private TimeOffService $timeoff,
		private TimeChangeService $timechange,
		private PayCalc $calc,
		private LeaveLedger $ledger,
		private ReportService $reports,
	) {
		parent::__construct($appName, $request, $userId, $access, $repo, $settings);
	}

	#[NoAdminRequired]
	public function me(): DataResponse {
		return $this->guard(function () {
			$role = $this->access->role($this->userId);
			$emp = $role === 'reports' ? null : $this->myEmp();
			return [
				'uid' => $this->userId, 'role' => $role,
				'overview' => $emp ? $this->clock->overview($emp) : null,
				'settings' => $this->settings->forClient($role === 'admin'),
				'report_types' => ReportService::TYPES,
				'timeoff_types' => LeaveLedger::meta(),
				'station_url' => ($role === 'admin' && $this->settings->get()['kiosk_enabled'])
					? '/index.php/apps/timeclock/station/' . $this->settings->get()['kiosk_token'] : null,
			];
		});
	}

	#[NoAdminRequired]
	public function clockIn(int $employee_id = 0, int $job_id = 0, string $note = '', string $photo = '', float $lat = 0, float $lng = 0): DataResponse {
		return $this->guard(function () use ($employee_id, $job_id, $note, $photo, $lat, $lng) {
			$e = $this->target($employee_id);
			$src = ($employee_id && $e['uid'] !== $this->userId) ? 'manager' : 'web';
			$this->clock->clockIn($e, compact('job_id', 'note', 'photo', 'lat', 'lng'), (string)$this->userId, $src);
			return $this->clock->overview($e);
		});
	}

	#[NoAdminRequired]
	public function clockOut(int $employee_id = 0, string $note = ''): DataResponse {
		return $this->guard(function () use ($employee_id, $note) {
			$e = $this->target($employee_id);
			$src = ($employee_id && $e['uid'] !== $this->userId) ? 'manager' : 'web';
			$this->clock->clockOut($e, ['note' => $note], (string)$this->userId, $src);
			return $this->clock->overview($e);
		});
	}

	#[NoAdminRequired]
	public function switchJob(int $job_id = 0, string $note = '', string $photo = '', float $lat = 0, float $lng = 0): DataResponse {
		return $this->guard(function () use ($job_id, $note, $photo, $lat, $lng) {
			$e = $this->target(0);
			$this->clock->switchJob($e, compact('job_id', 'note', 'photo', 'lat', 'lng'), (string)$this->userId, 'web');
			return $this->clock->overview($e);
		});
	}

	#[NoAdminRequired]
	public function forceOut(int $employee_id): DataResponse {
		return $this->guard(function () use ($employee_id) {
			$this->needManager();
			$e = $this->target($employee_id);
			$this->clock->clockOut($e, ['note' => 'Clocked out by manager'], (string)$this->userId, 'manager');
			return ['ok' => true];
		});
	}

	#[NoAdminRequired]
	public function whosin(): DataResponse {
		return $this->guard(function () {
			if (!$this->access->isReporter($this->userId)) {
				throw new UserError('Managers only.', 403);
			}
			return $this->reports->run('whosin', []);
		});
	}

	#[NoAdminRequired]
	public function punches(int $employee_id = 0, string $from = '', string $to = ''): DataResponse {
		return $this->guard(function () use ($employee_id, $from, $to) {
			$e = $this->target($employee_id);
			$from = $from ?: $this->calc->weekStart($this->calc->today());
			$to = $to ?: $this->calc->today();
			$f = $this->calc->parseDate($from)->getTimestamp();
			$t = $this->calc->parseDate($to)->modify('+1 day')->getTimestamp();
			$out = [];
			foreach ($this->repo->all('punches', [['employee_id', '=', $e['id']], ['clock_in', '>=', $f], ['clock_in', '<', $t]], 'clock_in', true) as $p) {
				$p['has_photo'] = $p['photo'] !== '';
				unset($p['photo']);
				$p['job'] = $this->clock->jobName($p['job_id']);
				$out[] = $p;
			}
			return ['employee' => ['id' => $e['id'], 'name' => $e['name']], 'punches' => $out, 'summary' => $this->calc->compute($e, $from, $to)];
		});
	}

	/**
	 * Printable per-employee statements: hours for the period plus the leave year's gained / used / balance
	 * (as of the period end). Reporters and managers may ask for any employees; everyone else gets only their own.
	 */
	#[NoAdminRequired]
	public function statements(string $from = '', string $to = '', string $employee_ids = ''): DataResponse {
		return $this->guard(function () use ($from, $to, $employee_ids) {
			$from = $from ?: $this->calc->weekStart($this->calc->today());
			$to = $to ?: $this->calc->today();
			if ($this->calc->parseDate($to) < $this->calc->parseDate($from)) {
				throw new UserError('The end date is before the start date.');
			}
			if ($this->access->isReporter($this->userId)) {
				$ids = array_values(array_unique(array_filter(array_map('intval', explode(',', $employee_ids)))));
				if (!$ids) {
					throw new UserError('Choose at least one employee.');
				}
				if (count($ids) > 400) {
					throw new UserError('Choose 400 employees or fewer at a time.');
				}
				$emps = [];
				foreach ($ids as $id) {
					if ($e = $this->repo->one('employees', $id)) {
						$emps[] = $e;
					}
				}
			} else {
				if (!$this->settings->get()['employee_view_own']) {
					throw new UserError('Not allowed.', 403);
				}
				$emps = [$this->target(0)];
			}
			$f = $this->calc->parseDate($from)->getTimestamp();
			$t = $this->calc->parseDate($to)->modify('+1 day')->getTimestamp();
			$out = [];
			foreach ($emps as $e) {
				$punches = [];
				foreach ($this->repo->all('punches', [['employee_id', '=', $e['id']], ['clock_in', '>=', $f], ['clock_in', '<', $t]], 'clock_in') as $p) {
					$punches[] = [
						'clock_in' => $p['clock_in'], 'clock_out' => $p['clock_out'], 'job' => $this->clock->jobName($p['job_id']),
						'source' => $p['source'], 'note' => $p['note'], 'edited' => $p['edited'],
					];
				}
				$out[] = [
					'employee' => ['id' => $e['id'], 'name' => $e['name'], 'volunteer' => !empty($e['volunteer'])],
					'punches' => $punches, 'summary' => $this->calc->compute($e, $from, $to),
					'leave' => $this->ledger->balances($e, $to),
				];
			}
			return ['from' => $from, 'to' => $to, 'statements' => $out];
		});
	}

	#[NoAdminRequired]
	public function photo(int $id): DataResponse {
		return $this->guard(function () use ($id) {
			$p = $this->repo->one('punches', $id);
			if (!$p) {
				throw new UserError('Not found', 404);
			}
			$this->target($p['employee_id']);
			return ['photo' => $p['photo']];
		});
	}

	private function checkLock(int $ts): void {
		if ($this->calc->isLocked($ts)) {
			throw new UserError('This pay period is locked (through ' . $this->settings->get()['lock_through'] . '). Change the lock date in Setup to edit it.', 403);
		}
	}

	private function validatePunch(array $d, ?int $ignoreId): array {
		$in = (int)($d['clock_in'] ?? 0);
		$out = isset($d['clock_out']) && $d['clock_out'] !== null && $d['clock_out'] !== '' ? (int)$d['clock_out'] : null;
		if ($in <= 0) {
			throw new UserError('Clock-in time is required.');
		}
		if ($out !== null && $out <= $in) {
			throw new UserError('Clock-out must be after clock-in.');
		}
		$this->checkLock($in);
		if ($ignoreId !== null && ($old = $this->repo->one('punches', $ignoreId))) {
			$this->checkLock($old['clock_in']);
		}
		if (trim((string)($d['reason'] ?? '')) === '') {
			throw new UserError('Please give a reason for this change (it is recorded in the audit trail).');
		}
		foreach ($this->repo->all('punches', [['employee_id', '=', (int)$d['employee_id']]]) as $p) {
			if ($p['id'] === $ignoreId) {
				continue;
			}
			$pOut = $p['clock_out'] ?? PHP_INT_MAX;
			if ($in < $pOut && ($out ?? PHP_INT_MAX) > $p['clock_in']) {
				throw new UserError('This overlaps another punch (' . $this->calc->fmt($p['clock_in']) . ').');
			}
		}
		return ['clock_in' => $in, 'clock_out' => $out];
	}

	#[NoAdminRequired]
	public function createPunch(int $employee_id, int $clock_in, ?int $clock_out = null, int $job_id = 0, string $note = '', bool $force_ot = false, string $reason = ''): DataResponse {
		return $this->guard(function () use ($employee_id, $clock_in, $clock_out, $job_id, $note, $force_ot, $reason) {
			$this->needManager();
			$e = $this->target($employee_id);
			$t = $this->validatePunch(['employee_id' => $e['id'], 'clock_in' => $clock_in, 'clock_out' => $clock_out, 'reason' => $reason], null);
			$id = $this->repo->insert('punches', $t + [
				'employee_id' => $e['id'], 'job_id' => $job_id, 'note' => $note, 'force_ot' => (int)$force_ot,
				'source' => 'manager', 'created_by' => (string)$this->userId, 'edited' => 1, 'edit_reason' => $reason,
			]);
			$this->clock->audit((string)$this->userId, 'punch_add', $e['id'], "#$id {$this->calc->fmt($clock_in)} → {$this->calc->fmt($clock_out)}: $reason");
			return $this->repo->one('punches', $id);
		});
	}

	#[NoAdminRequired]
	public function updatePunch(int $id, int $clock_in, ?int $clock_out = null, int $job_id = 0, string $note = '', bool $force_ot = false, string $reason = ''): DataResponse {
		return $this->guard(function () use ($id, $clock_in, $clock_out, $job_id, $note, $force_ot, $reason) {
			$this->needManager();
			$p = $this->repo->one('punches', $id);
			if (!$p) {
				throw new UserError('Punch not found.', 404);
			}
			$t = $this->validatePunch(['employee_id' => $p['employee_id'], 'clock_in' => $clock_in, 'clock_out' => $clock_out, 'reason' => $reason], $id);
			$this->repo->update('punches', $id, $t + ['job_id' => $job_id, 'note' => $note, 'force_ot' => (int)$force_ot, 'edited' => 1, 'edit_reason' => $reason]);
			$this->clock->audit((string)$this->userId, 'punch_edit', $p['employee_id'], "#$id was {$this->calc->fmt($p['clock_in'])} → {$this->calc->fmt($p['clock_out'])}; now {$this->calc->fmt($clock_in)} → {$this->calc->fmt($clock_out)}: $reason");
			return $this->repo->one('punches', $id);
		});
	}

	#[NoAdminRequired]
	public function deletePunch(int $id, string $reason = ''): DataResponse {
		return $this->guard(function () use ($id, $reason) {
			$this->needManager();
			$p = $this->repo->one('punches', $id);
			if (!$p) {
				throw new UserError('Punch not found.', 404);
			}
			if (trim($reason) === '') {
				throw new UserError('Please give a reason for deleting this punch.');
			}
			$this->checkLock($p['clock_in']);
			$this->repo->delete('punches', $id);
			$this->clock->audit((string)$this->userId, 'punch_delete', $p['employee_id'], "#$id {$this->calc->fmt($p['clock_in'])} → {$this->calc->fmt($p['clock_out'])}: $reason");
			return ['ok' => true];
		});
	}

	#[NoAdminRequired]
	public function timeoff(int $employee_id = 0, string $status = '', int $balance_for = 0): DataResponse {
		return $this->guard(function () use ($employee_id, $status, $balance_for) {
			$where = [];
			if ($employee_id || !$this->access->isManager($this->userId)) {
				$where[] = ['employee_id', '=', $this->target($employee_id)['id']];
			}
			if ($status !== '') {
				$where[] = ['status', '=', $status];
			}
			$names = [];
			foreach ($this->repo->all('employees') as $e) {
				$names[$e['id']] = $e['name'];
			}
			$rows = $this->repo->all('timeoff', $where, 'id', true, 300);
			foreach ($rows as &$r) {
				$r['employee'] = $names[$r['employee_id']] ?? '?';
			}
			$who = $balance_for ?: $employee_id;
			$e = $who || !$this->access->isManager($this->userId) ? $this->target($who) : $this->myEmp();
			return ['requests' => $rows, 'balances' => $e ? $this->ledger->balances($e) : null];
		});
	}

	#[NoAdminRequired]
	public function requestTimeoff(string $type, string $start_date, string $end_date = '', float $hours_per_day = 8, string $note = '', int $employee_id = 0): DataResponse {
		return $this->guard(function () use ($type, $start_date, $end_date, $hours_per_day, $note, $employee_id) {
			$e = $this->target($employee_id);
			return $this->timeoff->request($e, $type, $start_date, $end_date ?: $start_date, $hours_per_day, $note, (string)$this->userId);
		});
	}

	#[NoAdminRequired]
	public function decideTimeoff(int $id, bool $approve = false): DataResponse {
		return $this->guard(function () use ($id, $approve) {
			$this->needManager();
			return $this->timeoff->decide($id, $approve, (string)$this->userId);
		});
	}

	#[NoAdminRequired]
	public function cancelTimeoff(int $id): DataResponse {
		return $this->guard(function () use ($id) {
			$r = $this->repo->one('timeoff', $id);
			if (!$r) {
				throw new UserError('Not found', 404);
			}
			$isMgr = $this->access->isManager($this->userId);
			if (!$isMgr) {
				$me = $this->target(0);
				if ($r['employee_id'] !== $me['id'] || $r['status'] !== 'pending') {
					throw new UserError('You can only cancel your own pending requests.', 403);
				}
			}
			$this->timeoff->cancel($id, (string)$this->userId);
			return ['ok' => true];
		});
	}

	/** Time-change requests: managers see everyone's, staff only their own. */
	#[NoAdminRequired]
	public function timechanges(int $employee_id = 0, string $status = ''): DataResponse {
		return $this->guard(function () use ($employee_id, $status) {
			$where = [];
			if ($employee_id || !$this->access->isManager($this->userId)) {
				$where[] = ['employee_id', '=', $this->target($employee_id)['id']];
			}
			if ($status !== '') {
				$where[] = ['status', '=', $status];
			}
			$names = [];
			foreach ($this->repo->all('employees') as $e) {
				$names[$e['id']] = $e['name'];
			}
			$rows = $this->timechange->describe($this->repo->all('timechange', $where, 'id', true, 300));
			foreach ($rows as &$r) {
				$r['employee'] = $names[$r['employee_id']] ?? '?';
			}
			return ['requests' => $rows];
		});
	}

	#[NoAdminRequired]
	public function decideTimechange(int $id, bool $approve = false): DataResponse {
		return $this->guard(function () use ($id, $approve) {
			$this->needManager();
			return $this->timechange->decide($id, $approve, (string)$this->userId);
		});
	}

	#[NoAdminRequired]
	public function cancelTimechange(int $id): DataResponse {
		return $this->guard(function () use ($id) {
			$r = $this->repo->one('timechange', $id);
			if (!$r) {
				throw new UserError('Not found', 404);
			}
			if (!$this->access->isManager($this->userId)) {
				$me = $this->target(0);
				if ($r['employee_id'] !== $me['id'] || $r['status'] !== 'pending') {
					throw new UserError('You can only cancel your own pending requests.', 403);
				}
			}
			$this->timechange->cancel($id, (string)$this->userId);
			return ['ok' => true];
		});
	}

	#[NoAdminRequired]
	public function tips(int $employee_id = 0, string $from = '', string $to = ''): DataResponse {
		return $this->guard(function () use ($employee_id, $from, $to) {
			$e = $this->target($employee_id);
			$from = $from ?: date('Y-m-01');
			$to = $to ?: date('Y-m-d');
			return $this->repo->all('tips', [['employee_id', '=', $e['id']], ['date', '>=', $from], ['date', '<=', $to]], 'date', true);
		});
	}

	#[NoAdminRequired]
	public function addTip(string $date = '', float $cash = 0, float $card = 0, float $paid_out = 0, string $note = '', int $employee_id = 0): DataResponse {
		return $this->guard(function () use ($date, $cash, $card, $paid_out, $note, $employee_id) {
			$e = $this->target($employee_id);
			if ($cash < 0 || $card < 0 || $paid_out < 0 || ($cash + $card + $paid_out) <= 0) {
				throw new UserError('Enter a tip amount.');
			}
			$id = $this->repo->insert('tips', ['employee_id' => $e['id'], 'date' => $date ?: $this->calc->today(), 'cash' => $cash, 'card' => $card, 'paid_out' => $paid_out, 'note' => $note]);
			$this->clock->audit((string)$this->userId, 'tip', $e['id'], "cash $cash card $card out $paid_out");
			return $this->repo->one('tips', $id);
		});
	}

	#[NoAdminRequired]
	public function deleteTip(int $id): DataResponse {
		return $this->guard(function () use ($id) {
			$t = $this->repo->one('tips', $id);
			if (!$t) {
				throw new UserError('Not found', 404);
			}
			$this->target($t['employee_id']);
			$this->repo->delete('tips', $id);
			return ['ok' => true];
		});
	}
}
