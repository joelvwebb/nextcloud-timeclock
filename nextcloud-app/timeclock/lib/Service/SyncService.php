<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use OCA\TimeClock\Db\Repo;

/**
 * Server side of the desktop app's offline sync.
 *  pull: full snapshot (server is authoritative)
 *  push: ordered, idempotent list of changes recorded while offline
 */
class SyncService {
	private const FK = [
		'employees' => ['department_id' => 'departments', 'shift_id' => 'shifts', 'job_id' => 'jobs'],
		'leave_rules' => ['employee_id' => 'employees'],
		'timeoff' => ['employee_id' => 'employees'],
		'punches' => ['employee_id' => 'employees', 'job_id' => 'jobs', 'timeoff_id' => 'timeoff'],
		'timechange' => ['employee_id' => 'employees', 'punch_id' => 'punches'],
		'tips' => ['employee_id' => 'employees'],
		'adjustments' => ['employee_id' => 'employees'],
		'messages' => ['employee_id' => 'employees'],
		'audit' => ['employee_id' => 'employees'],
	];

	public function __construct(
		private Repo $repo,
		private SettingsService $settings,
		private TimeOffService $timeoff,
		private TimeChangeService $timechange,
	) {
	}

	public function pull(): array {
		$tables = [];
		foreach (DataService::ORDER as $t) {
			$rows = $t === 'audit' ? array_reverse($this->repo->all('audit', [], 'ts', true, 3000)) : $this->repo->all($t);
			$tables[$t] = array_map(function ($r) {
				unset($r['cid']);
				return $r;
			}, $rows);
		}
		$set = $this->settings->get();
		unset($set['kiosk_token'], $set['alert_email'], $set['admin_group'], $set['manager_group']);
		return ['server_time' => time(), 'settings' => $set, 'tables' => $tables];
	}

	private function resolve(int $v, string $ref, array $map): int {
		if ($v >= 0) {
			return $v;
		}
		if (!isset($map[$ref][$v])) {
			throw new UserError("Unresolved reference to new $ref record");
		}
		return $map[$ref][$v];
	}

	private function remap(string $t, array $d, array $map): array {
		foreach (self::FK[$t] ?? [] as $col => $ref) {
			if (isset($d[$col])) {
				$d[$col] = $this->resolve((int)$d[$col], $ref, $map);
			}
		}
		return $d;
	}

	public function push(array $ops, string $actor): array {
		$map = [];
		$results = [];
		foreach ($ops as $i => $op) {
			try {
				$results[] = ['i' => $i, 'ok' => true] + $this->apply((array)$op, $map, $actor);
			} catch (\Throwable $e) {
				$results[] = ['i' => $i, 'ok' => false, 'error' => $e->getMessage()];
			}
		}
		return ['results' => $results, 'map' => $map];
	}

	private function apply(array $op, array &$map, string $actor): array {
		$t = (string)($op['t'] ?? '');
		if ($t === 'settings') {
			$this->settings->save((array)$op['d']);
			return [];
		}
		if ($t === 'decide') {
			if (($op['e'] ?? 'timeoff') === 'timechange') {
				$this->timechange->decide($this->resolve((int)$op['id'], 'timechange', $map), !empty($op['approve']), $actor);
				return [];
			}
			$id = $this->resolve((int)$op['id'], 'timeoff', $map);
			$this->timeoff->decide($id, !empty($op['approve']), $actor);
			return [];
		}
		$e = (string)($op['e'] ?? '');
		if (!in_array($e, DataService::ORDER, true)) {
			throw new UserError('Unknown table');
		}
		if ($t === 'insert') {
			$cid = (string)($op['cid'] ?? '');
			if ($cid !== '' && ($ex = $this->repo->firstWhere($e, [['cid', '=', $cid]]))) {
				$id = $ex['id'];
			} else {
				$d = $this->remap($e, (array)$op['d'], $map);
				if ($cid !== '') {
					$d['cid'] = $cid;
				}
				$id = $this->repo->insert($e, $d);
			}
			if (isset($op['lid'])) {
				$map[$e][(int)$op['lid']] = $id;
			}
			return ['id' => $id];
		}
		$id = $this->resolve((int)($op['id'] ?? 0), $e, $map);
		if ($t === 'update') {
			if (!$this->repo->one($e, $id)) {
				throw new UserError('Record no longer exists on the server');
			}
			$this->repo->update($e, $id, $this->remap($e, (array)$op['d'], $map));
			return ['id' => $id];
		}
		if ($t === 'delete') {
			if ($e === 'timeoff') {
				$this->repo->deleteWhere('punches', 'timeoff_id', $id);
			}
			$this->repo->delete($e, $id);
			return ['id' => $id];
		}
		throw new UserError('Unknown operation');
	}
}
