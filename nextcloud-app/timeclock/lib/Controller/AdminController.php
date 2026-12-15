<?php
declare(strict_types=1);

namespace OCA\TimeClock\Controller;

use OCA\TimeClock\Db\Repo;
use OCA\TimeClock\Service\Access;
use OCA\TimeClock\Service\DataService;
use OCA\TimeClock\Service\LeaveLedger;
use OCA\TimeClock\Service\SettingsService;
use OCA\TimeClock\Service\UserError;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;
use OCP\IGroupManager;
use OCP\IUserManager;

class AdminController extends BaseController {
	private const ENTITIES = ['employees', 'departments', 'jobs', 'shifts', 'holidays', 'messages', 'adjustments'];
	private const PUBLIC_READ = ['departments', 'jobs', 'shifts', 'holidays'];

	public function __construct(
		string $appName,
		IRequest $request,
		?string $userId,
		Access $access,
		Repo $repo,
		SettingsService $settings,
		private IUserManager $users,
		private IGroupManager $groups,
		private DataService $data,
	) {
		parent::__construct($appName, $request, $userId, $access, $repo, $settings);
	}

	/** Every change to settings, master data, pay rules, backups and imports is recorded with the acting user. */
	private function audit(string $action, string $detail, int $empId = 0): void {
		$this->repo->insert('audit', ['ts' => time(), 'actor' => (string)$this->userId, 'action' => $action, 'employee_id' => $empId, 'detail' => mb_substr($detail, 0, 1000)]);
	}

	private function entity(string $e): string {
		if (!in_array($e, self::ENTITIES, true)) {
			throw new UserError('Unknown entity', 404);
		}
		return $e;
	}

	private function checkEmployee(array $d, ?int $id): array {
		// PINs may be shared: the station always asks for the name first. Badges sign in without a name, so a badge
		// must be unique and may not equal anyone's PIN, and a PIN may not equal someone's badge.
		$checks = ['badge' => ['pin', 'badge'], 'pin' => ['badge']];
		foreach ($checks as $k => $against) {
			if (!empty($d[$k])) {
				foreach ($against as $k2) {
					$other = $this->repo->firstWhere('employees', [[$k2, '=', (string)$d[$k]]]);
					if ($other && $other['id'] !== $id) {
						throw new UserError($k === 'pin' ? 'That PIN is the badge code of ' . $other['name'] . '. Choose another PIN.' : "That badge code is already used by {$other['name']}.");
					}
				}
			}
		}
		if (!empty($d['uid'])) {
			$other = $this->repo->firstWhere('employees', [['uid', '=', (string)$d['uid']]]);
			if ($other && $other['id'] !== $id) {
				throw new UserError('That Nextcloud user is already linked to ' . $other['name'] . '. Unlink it there first.');
			}
		}
		if (!empty($d['pin']) && !preg_match('/^\d{3,10}$/', (string)$d['pin'])) {
			throw new UserError('PIN must be 3–10 digits.');
		}
		if (isset($d['name']) && trim((string)$d['name']) === '') {
			throw new UserError('Name is required.');
		}
		return \OCA\TimeClock\Service\DataService::payRules($d, $id ? ($this->repo->one('employees', $id) ?: []) : []);
	}

	#[NoAdminRequired]
	public function list(string $entity): DataResponse {
		return $this->guard(function () use ($entity) {
			$entity = $this->entity($entity);
			if (!in_array($entity, self::PUBLIC_READ, true) && !$this->access->isReporter($this->userId)) {
				$this->needManager();
			}
			$order = ['employees' => 'name', 'departments' => 'name', 'jobs' => 'name', 'shifts' => 'name', 'holidays' => 'date', 'messages' => 'id', 'adjustments' => 'date'][$entity];
			$rows = $this->repo->all($entity, [], $order);
			if ($entity === 'employees' && !$this->access->isAdmin($this->userId)) {
				foreach ($rows as &$r) {
					unset($r['pin'], $r['badge']);
				}
			}
			return $rows;
		});
	}

	#[NoAdminRequired]
	public function create(string $entity): DataResponse {
		return $this->guard(function () use ($entity) {
			$this->needAdmin();
			$entity = $this->entity($entity);
			$d = $this->request->getParams();
			if ($entity === 'employees') {
				$d = $this->checkEmployee($d, null);
				if (empty($d['pin'])) {
					$d['pin'] = $this->access->randomPin();
				}
				$d += ['active' => 1, 'hire_date' => date('Y-m-d')];
			}
			$id = $this->repo->insert($entity, $d);
			$this->audit('admin_create', "$entity #$id " . ($d['name'] ?? $d['date'] ?? ''), $entity === 'employees' ? $id : (int)($d['employee_id'] ?? 0));
			return $this->repo->one($entity, $id);
		});
	}

	#[NoAdminRequired]
	public function update(string $entity, int $id): DataResponse {
		return $this->guard(function () use ($entity, $id) {
			$this->needAdmin();
			$entity = $this->entity($entity);
			if (!$this->repo->one($entity, $id)) {
				throw new UserError('Not found', 404);
			}
			$d = $this->request->getParams();
			if ($entity === 'employees') {
				$d = $this->checkEmployee($d, $id);
			}
			$this->repo->update($entity, $id, $d);
			$this->audit('admin_update', "$entity #$id fields: " . implode(', ', array_diff(array_keys($d), ['pin', 'badge'])) . (isset($d['pin']) || isset($d['badge']) ? ', credentials' : ''), $entity === 'employees' ? $id : 0);
			return $this->repo->one($entity, $id);
		});
	}

	#[NoAdminRequired]
	public function delete(string $entity, int $id): DataResponse {
		return $this->guard(function () use ($entity, $id) {
			$this->needAdmin();
			$entity = $this->entity($entity);
			if ($entity === 'employees' && $this->repo->firstWhere('punches', [['employee_id', '=', $id]])) {
				throw new UserError('This employee has punches. Mark them inactive instead of deleting.');
			}
			$this->repo->delete($entity, $id);
			if ($entity === 'employees') {
				$this->repo->deleteWhere('leave_rules', 'employee_id', $id);
			}
			$this->audit('admin_delete', "$entity #$id", $entity === 'employees' ? $id : 0);
			return ['ok' => true];
		});
	}

	/** Per-type leave rules of one employee (every tracked type is listed, defaults when unset). */
	#[NoAdminRequired]
	public function leaveRules(int $id): DataResponse {
		return $this->guard(function () use ($id) {
			$this->needAdmin();
			if (!$this->repo->one('employees', $id)) {
				throw new UserError('Not found', 404);
			}
			$have = [];
			foreach ($this->repo->all('leave_rules', [['employee_id', '=', $id]]) as $r) {
				$have[$r['type']] = $r;
			}
			$out = [];
			foreach (LeaveLedger::tracked() as $k => $meta) {
				$r = $have[$k] ?? [];
				$out[] = ['type' => $k, 'label' => $meta['label'], 'method' => $r['method'] ?? 'none', 'rate' => $r['rate'] ?? 0, 'annual' => $r['annual'] ?? 0,
					'cap' => $r['cap'] ?? 0, 'carry' => $r['carry'] ?? 0, 'wait_days' => $r['wait_days'] ?? 0];
			}
			return ['rules' => $out];
		});
	}

	#[NoAdminRequired]
	public function saveLeaveRules(int $id, array $rules = []): DataResponse {
		return $this->guard(function () use ($id, $rules) {
			$this->needAdmin();
			if (!$this->repo->one('employees', $id)) {
				throw new UserError('Not found', 404);
			}
			foreach ($rules as $r) {
				$t = (string)($r['type'] ?? '');
				if (!isset(LeaveLedger::tracked()[$t])) {
					throw new UserError('Unknown leave type');
				}
				$r['method'] = (string)($r['method'] ?? 'none');
				foreach (['rate', 'annual', 'cap', 'carry', 'wait_days'] as $f) {
					$r[$f] = (float)($r[$f] ?? 0);
				}
				LeaveLedger::validateRule($r);
				$this->data->saveRule($id, $t, $r);
			}
			$this->audit('admin_update', 'leave rules', $id);
			return ['ok' => true];
		});
	}

	/** Nextcloud accounts, for linking an employee to a login (People → Edit). */
	#[NoAdminRequired]
	public function ncUsers(): DataResponse {
		return $this->guard(function () {
			$this->needAdmin();
			$out = [];
			foreach ($this->users->search('') as $u) {
				$out[] = ['uid' => $u->getUID(), 'name' => $u->getDisplayName(), 'email' => (string)$u->getEMailAddress(), 'enabled' => $u->isEnabled()];
			}
			usort($out, fn ($a, $b) => strcasecmp($a['name'], $b['name']));
			return $out;
		});
	}

	/** Nextcloud groups, for the access settings (Setup → General). */
	#[NoAdminRequired]
	public function ncGroups(): DataResponse {
		return $this->guard(function () {
			$this->needAdmin();
			$out = [];
			foreach ($this->groups->search('') as $g) {
				$out[] = ['gid' => $g->getGID(), 'name' => $g->getDisplayName(), 'count' => $g->count()];
			}
			usort($out, fn ($a, $b) => strcasecmp($a['name'], $b['name']));
			return $out;
		});
	}

	#[NoAdminRequired]
	public function importUsers(): DataResponse {
		return $this->guard(function () {
			$this->needAdmin();
			$added = 0;
			$this->users->callForSeenUsers(function ($u) use (&$added) {
				if (!$u->isEnabled() || $this->repo->firstWhere('employees', [['uid', '=', $u->getUID()]])) {
					return;
				}
				$this->repo->insert('employees', [
					'uid' => $u->getUID(), 'name' => $u->getDisplayName(), 'email' => (string)$u->getEMailAddress(),
					'pin' => $this->access->randomPin(), 'active' => 1, 'hire_date' => date('Y-m-d'),
				]);
				$added++;
			});
			return ['added' => $added];
		});
	}

	#[NoAdminRequired]
	public function getSettings(): DataResponse {
		return $this->guard(function () {
			$this->needAdmin();
			return $this->settings->forClient(true);
		});
	}

	#[NoAdminRequired]
	public function saveSettings(): DataResponse {
		return $this->guard(function () {
			$this->needAdmin();
			$before = $this->settings->get();
			$this->settings->save($this->request->getParams());
			$after = $this->settings->get();
			$changed = array_keys(array_filter($after, fn ($v, $k) => ($before[$k] ?? null) !== $v && $k !== 'kiosk_token', ARRAY_FILTER_USE_BOTH));
			if ($before['kiosk_token'] !== $after['kiosk_token']) {
				$changed[] = 'kiosk_token (regenerated)';
			}
			$this->audit('admin_settings', $changed ? implode(', ', $changed) : 'saved, no changes');
			$out = $this->settings->forClient(true);
			$warn = [];
			foreach (['admin_users' => 'Administrator', 'report_users' => 'Report-only'] as $k => $label) {
				$bad = $this->access->unknownUsers((string)$after[$k]);
				if ($bad) {
					$warn[] = "$label list has no matching Nextcloud account for: " . implode(', ', $bad);
				}
			}
			$out['_warnings'] = $warn;
			return $out;
		});
	}

	#[NoAdminRequired]
	public function export(): DataResponse {
		return $this->guard(function () {
			$this->needAdmin();
			$this->audit('data_export', 'full database export');
			return $this->data->export();
		});
	}

	#[NoAdminRequired]
	public function import(array $data = [], string $mode = 'merge'): DataResponse {
		return $this->guard(function () use ($data, $mode) {
			$this->needAdmin();
			if (!in_array($mode, ['merge', 'replace'], true)) {
				throw new UserError('Invalid mode');
			}
			$res = $this->data->import($data, $mode);
			$this->audit('data_import', "database import ($mode)");
			return $res;
		});
	}

	#[NoAdminRequired]
	public function importRows(string $entity = '', array $rows = []): DataResponse {
		return $this->guard(function () use ($entity, $rows) {
			$this->needAdmin();
			$res = $this->data->importRows($entity, $rows);
			$this->audit('data_import', "CSV import: $entity (" . count($rows) . ' rows)');
			return $res;
		});
	}
}
