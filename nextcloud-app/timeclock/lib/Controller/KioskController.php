<?php
declare(strict_types=1);

namespace OCA\TimeClock\Controller;

use OCA\TimeClock\Db\Repo;
use OCA\TimeClock\Service\ClockService;
use OCA\TimeClock\Service\PayCalc;
use OCA\TimeClock\Service\SettingsService;
use OCA\TimeClock\Service\TimeChangeService;
use OCA\TimeClock\Service\TimeOffService;
use OCA\TimeClock\Service\UserError;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\BruteForceProtection;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\NotFoundResponse;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IRequest;

/**
 * Public, login-free PIN station. Reached through a secret URL token; every
 * action is authenticated with the employee's PIN / badge code (stateless).
 */
class KioskController extends Controller {
	public function __construct(
		string $appName,
		IRequest $request,
		private Repo $repo,
		private SettingsService $settings,
		private ClockService $clock,
		private TimeOffService $timeoff,
		private TimeChangeService $timechange,
		private PayCalc $calc,
	) {
		parent::__construct($appName, $request);
	}

	private function tokenOk(string $token): bool {
		$s = $this->settings->get();
		return $s['kiosk_enabled'] && $s['kiosk_token'] !== '' && hash_equals($s['kiosk_token'], $token);
	}

	private function deny(): DataResponse {
		return new DataResponse(['error' => 'Station not available.'], 404);
	}

	private function fail(string $msg, int $code = 400): DataResponse {
		return new DataResponse(['error' => $msg], $code);
	}

	/** @throws UserError */
	/**
	 * Staff pick their name from the list and type their PIN. A badge/card code (keyboard-style reader) is also
	 * accepted for the chosen person, or alone when nobody is selected. A PIN on its own is never enough.
	 */
	private function auth(string $pin, int $employeeId): array {
		$pin = trim($pin);
		if ($pin !== '') {
			if ($employeeId > 0) {
				$e = $this->repo->one('employees', $employeeId);
				if ($e && $e['active'] && (($e['pin'] !== '' && hash_equals((string)$e['pin'], $pin)) || ($e['badge'] !== '' && hash_equals((string)$e['badge'], $pin)))) {
					return $e;
				}
			} else {
				foreach ($this->repo->all('employees', [['active', '=', 1]]) as $e) {
					if ($e['badge'] !== '' && hash_equals((string)$e['badge'], $pin)) {
						return $e;
					}
				}
			}
		}
		throw new UserError('Invalid PIN.', 403);
	}

	private function run(string $token, callable $f): DataResponse {
		if (!$this->tokenOk($token)) {
			return $this->deny();
		}
		try {
			return new DataResponse($f());
		} catch (UserError $e) {
			$r = $this->fail($e->getMessage(), $e->getCode() ?: 400);
			if ($e->getCode() === 403) {
				$r->throttle(['action' => 'timeclock_pin']);
			}
			return $r;
		}
	}

	#[PublicPage]
	#[NoCSRFRequired]
	public function page(string $token): Response {
		if (!$this->tokenOk($token)) {
			return new NotFoundResponse();
		}
		$r = new TemplateResponse($this->appName, 'station', ['token' => $token, 'title' => $this->settings->get()['kiosk_title']], TemplateResponse::RENDER_AS_BASE);
		return $r;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	public function config(string $token): DataResponse {
		return $this->run($token, function () {
			$s = $this->settings->get();
			$list = [];
			foreach ($this->repo->all('employees', [['active', '=', 1]], 'name') as $e) {
				$list[] = ['id' => $e['id'], 'name' => $e['name'], 'status' => 'out'];
			}
			$this->addStatus($list);
			return [
				'title' => $s['kiosk_title'], 'list' => true, 'employees' => $list,
				'allow_timechange' => $s['kiosk_allow_timechange'],
				'capture_photo' => $s['capture_photo'], 'require_photo' => $s['require_photo'],
				'capture_geo' => $s['capture_geo'], 'require_note' => $s['require_note'],
				'allow_timeoff' => $s['kiosk_allow_timeoff'], 'allow_tips' => $s['kiosk_allow_tips'],
				'show_hours' => $s['kiosk_show_hours'], 'now' => time(),
				'timezone' => $s['timezone'],
				// for the "My hours" period picker
				'today' => $this->calc->today(), 'week_start' => (int)$s['week_start'], 'pay_period' => $s['pay_period'], 'pay_anchor' => $s['pay_anchor'],
			];
		});
	}

	/**
	 * Status shown as a coloured dot on the station's name list: in (green) = clocked in,
	 * leave (orange) = approved time off covering today, out (red) = everyone else.
	 */
	private function addStatus(array &$list): void {
		$today = $this->calc->today();
		$leave = [];
		foreach ($this->repo->all('timeoff', [['status', '=', 'approved'], ['start_date', '<=', $today], ['end_date', '>=', $today]]) as $t) {
			$leave[(int)$t['employee_id']] = (string)$t['type'];
		}
		$in = [];
		foreach ($this->repo->all('punches', [['clock_out', '=', null]]) as $p) {
			if (($p['source'] ?? '') !== 'timeoff') {
				$in[(int)$p['employee_id']] = true;
			}
		}
		foreach ($list as &$e) {
			$id = (int)$e['id'];
			$e['status'] = isset($in[$id]) ? 'in' : (isset($leave[$id]) ? 'leave' : 'out');
			if (isset($leave[$id])) {
				$e['leave'] = $leave[$id];
			}
		}
	}

	private function view(array $emp): array {
		$o = $this->clock->overview($emp);
		if (!$this->settings->get()['kiosk_show_hours']) {
			$o['week'] = null;
			$o['balances'] = null;
		}
		return $o;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function login(string $token, string $pin = '', int $employee_id = 0): DataResponse {
		return $this->run($token, fn () => $this->view($this->auth($pin, $employee_id)));
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function punch(string $token, string $pin = '', int $employee_id = 0, string $action = 'auto', int $job_id = 0, string $note = '', string $photo = '', float $lat = 0, float $lng = 0): DataResponse {
		return $this->run($token, function () use ($pin, $employee_id, $action, $job_id, $note, $photo, $lat, $lng) {
			$e = $this->auth($pin, $employee_id);
			$o = ['job_id' => $job_id, 'note' => $note, 'photo' => $photo, 'lat' => $lat, 'lng' => $lng];
			$actor = 'station:' . $e['name'];
			$open = $this->repo->openPunch($e['id']);
			if ($action === 'auto') {
				$action = $open ? 'out' : 'in';
			}
			if ($action === 'in') {
				$this->clock->clockIn($e, $o, $actor, 'station');
			} elseif ($action === 'out') {
				$this->clock->clockOut($e, $o, $actor, 'station');
			} elseif ($action === 'switch') {
				$this->clock->switchJob($e, $o, $actor, 'station');
			} else {
				throw new UserError('Unknown action.');
			}
			$v = $this->view($e);
			$v['did'] = $action;
			return $v;
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function timeoff(string $token, string $pin = '', int $employee_id = 0, string $type = 'vacation', string $start_date = '', string $end_date = '', float $hours_per_day = 8, string $note = ''): DataResponse {
		return $this->run($token, function () use ($pin, $employee_id, $type, $start_date, $end_date, $hours_per_day, $note) {
			if (!$this->settings->get()['kiosk_allow_timeoff']) {
				throw new UserError('Time off requests are not available here.', 400);
			}
			$e = $this->auth($pin, $employee_id);
			$this->timeoff->request($e, $type, $start_date, $end_date ?: $start_date, $hours_per_day, $note, 'station:' . $e['name']);
			return $this->view($e);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function cancelTimeoff(string $token, string $pin = '', int $employee_id = 0, int $id = 0): DataResponse {
		return $this->run($token, function () use ($pin, $employee_id, $id) {
			$e = $this->auth($pin, $employee_id);
			$r = $this->repo->one('timeoff', $id);
			if (!$r || $r['employee_id'] !== $e['id'] || $r['status'] !== 'pending') {
				throw new UserError('Only your own pending requests can be cancelled.', 400);
			}
			$this->timeoff->cancel($id, 'station:' . $e['name']);
			return $this->view($e);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function hours(string $token, string $pin = '', int $employee_id = 0, string $from = '', string $to = ''): DataResponse {
		return $this->run($token, function () use ($pin, $employee_id, $from, $to) {
			if (!$this->settings->get()['kiosk_show_hours']) {
				throw new UserError('Hours are not shown at this station.');
			}
			return $this->clock->hoursFor($this->auth($pin, $employee_id), $from, $to);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function tip(string $token, string $pin = '', int $employee_id = 0, string $date = '', float $cash = 0, float $card = 0, float $paid_out = 0, string $note = ''): DataResponse {
		return $this->run($token, function () use ($pin, $employee_id, $date, $cash, $card, $paid_out, $note) {
			if (!$this->settings->get()['kiosk_allow_tips']) {
				throw new UserError('Tip entry is not available here.', 400);
			}
			$e = $this->auth($pin, $employee_id);
			if ($cash < 0 || $card < 0 || $paid_out < 0 || ($cash + $card + $paid_out) <= 0) {
				throw new UserError('Enter a tip amount.');
			}
			$this->repo->insert('tips', ['employee_id' => $e['id'], 'date' => $date ?: date('Y-m-d'), 'cash' => $cash, 'card' => $card, 'paid_out' => $paid_out, 'note' => mb_substr($note, 0, 250)]);
			$this->clock->audit('station:' . $e['name'], 'tip', $e['id'], "cash $cash card $card out $paid_out");
			return $this->view($e);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function timechange(string $token, string $pin = '', int $employee_id = 0, int $punch_id = 0, string $date = '', string $start = '', string $end = '', string $reason = ''): DataResponse {
		return $this->run($token, function () use ($pin, $employee_id, $punch_id, $date, $start, $end, $reason) {
			if (!$this->settings->get()['kiosk_allow_timechange']) {
				throw new UserError('Time change requests are not available here.', 400);
			}
			$e = $this->auth($pin, $employee_id);
			$this->timechange->request($e, $punch_id, $date, $start, $end, $reason, 'station:' . $e['name']);
			return $this->view($e);
		});
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'timeclock_pin')]
	public function cancelTimechange(string $token, string $pin = '', int $employee_id = 0, int $id = 0): DataResponse {
		return $this->run($token, function () use ($pin, $employee_id, $id) {
			$e = $this->auth($pin, $employee_id);
			$r = $this->repo->one('timechange', $id);
			if (!$r || $r['employee_id'] !== $e['id'] || $r['status'] !== 'pending') {
				throw new UserError('Only your own pending requests can be cancelled.', 400);
			}
			$this->timechange->cancel($id, 'station:' . $e['name']);
			return $this->view($e);
		});
	}
}
