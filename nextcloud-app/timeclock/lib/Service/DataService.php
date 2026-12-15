<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use DateTimeImmutable;
use OCA\TimeClock\Db\Repo;

/**
 * Full backup export / restore (JSON) and row-wise CSV import.
 * The JSON format is shared with the desktop app.
 */
class DataService {
	public const ORDER = ['departments', 'jobs', 'shifts', 'holidays', 'employees', 'leave_rules', 'timeoff', 'punches', 'timechange', 'tips', 'adjustments', 'messages', 'audit'];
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
		private PayCalc $calc,
		private Access $access,
	) {
	}

	public function export(): array {
		$tables = [];
		foreach (self::ORDER as $t) {
			$tables[$t] = array_map(function ($r) {
				unset($r['cid']);
				return $r;
			}, $this->repo->all($t));
		}
		$set = $this->settings->get();
		unset($set['kiosk_token']);
		return ['app' => 'timeclock', 'format' => 1, 'exported_at' => gmdate('c'), 'settings' => $set, 'tables' => $tables];
	}

	private function naturalKey(string $t, array $r): string {
		return match ($t) {
			'departments', 'shifts' => strtolower((string)$r['name']),
			'jobs' => strtolower($r['code'] . '|' . $r['name']),
			'holidays' => (string)$r['date'],
			'employees' => ($r['uid'] ?? '') !== '' ? 'u:' . $r['uid'] : 'n:' . strtolower((string)$r['name']),
			'leave_rules' => $r['employee_id'] . '|' . $r['type'],
			'timeoff' => implode('|', [$r['employee_id'], $r['type'], $r['start_date'], $r['end_date']]),
			'timechange' => $r['employee_id'] . '|' . $r['clock_in'] . '|' . $r['clock_out'],
			'punches' => $r['employee_id'] . '|' . $r['clock_in'],
			'tips' => implode('|', [$r['employee_id'], $r['date'], $r['cash'], $r['card'], $r['paid_out']]),
			'adjustments' => implode('|', [$r['employee_id'], $r['type'], $r['date'], $r['hours']]),
			'messages' => $r['employee_id'] . '|' . $r['text'],
			'audit' => implode('|', [$r['ts'], $r['actor'], $r['action'], $r['employee_id'], md5((string)$r['detail'])]),
		};
	}

	/** All keys a row is known by: employees match on their Nextcloud user id OR their name. */
	private function keys(string $t, array $r): array {
		if ($t !== 'employees') {
			return [$this->naturalKey($t, $r)];
		}
		$k = ['n:' . strtolower(preg_replace('/\s+/', ' ', trim((string)$r['name'])))];
		if (($r['uid'] ?? '') !== '') {
			array_unshift($k, 'u:' . $r['uid']);
		}
		return $k;
	}

	/**
	 * @param bool $simulate count what would be added without writing anything (dry run)
	 * @return array<string,array{added:int,skipped:int,names?:list<string>}>
	 */
	public function import(array $data, string $mode, bool $simulate = false): array {
		if (($data['app'] ?? '') !== 'timeclock' || !isset($data['tables']) || !is_array($data['tables'])) {
			throw new UserError('This is not a Time Clock backup file.');
		}
		if (($data['format'] ?? 0) > 1) {
			throw new UserError('This backup was made by a newer version.');
		}
		if ($mode === 'replace' && !$simulate) {
			foreach (array_reverse(self::ORDER) as $t) {
				$this->repo->deleteAll($t);
			}
		}
		$map = [];
		$report = [];
		$fake = 0;
		foreach (self::ORDER as $t) {
			$existing = [];
			if ($mode !== 'replace') {
				foreach ($this->repo->all($t) as $r) {
					foreach ($this->keys($t, $r) as $k) {
						$existing[$k] ??= $r['id'];
					}
				}
			}
			$report[$t] = ['added' => 0, 'skipped' => 0];
			foreach (($data['tables'][$t] ?? []) as $row) {
				$old = (int)($row['id'] ?? 0);
				foreach (self::FK[$t] ?? [] as $col => $ref) {
					if (!empty($row[$col])) {
						$row[$col] = $map[$ref][(int)$row[$col]] ?? 0;
					}
				}
				$row = $this->repo->clean($t, $row);
				$keys = $this->keys($t, $row + $this->blank($t));
				$hit = null;
				foreach ($keys as $k) {
					if (isset($existing[$k])) {
						$hit = $existing[$k];
						break;
					}
				}
				if ($hit !== null) {
					$map[$t][$old] = $hit;
					$report[$t]['skipped']++;
					continue;
				}
				$id = $simulate ? --$fake : $this->repo->insert($t, $row);
				if ($t === 'employees') {
					$report[$t]['names'][] = (string)$row['name'];
				}
				foreach ($keys as $k) {
					$existing[$k] = $id;
				}
				$map[$t][$old] = $id;
				$report[$t]['added']++;
			}
		}
		if (!$simulate && !empty($data['settings']) && is_array($data['settings']) && $mode === 'replace') {
			unset($data['settings']['kiosk_token']);
			$this->settings->save($data['settings']);
		}
		return $report;
	}

	private function blank(string $t): array {
		$o = [];
		foreach (Repo::SCHEMA[$t] as $c => $ty) {
			$o[$c] = $ty === 's' ? '' : 0;
		}
		return $o;
	}

	/* ------------------------------ CSV rows ------------------------------ */

	private static function norm(array $row): array {
		$o = [];
		foreach ($row as $k => $v) {
			$o[strtolower(str_replace([' ', '-'], '_', trim((string)$k)))] = is_string($v) ? trim($v) : $v;
		}
		return $o;
	}

	private static function bool(mixed $v, bool $def = false): int {
		if ($v === null || $v === '') {
			return $def ? 1 : 0;
		}
		return in_array(strtolower((string)$v), ['1', 'y', 'yes', 'true', 'x'], true) ? 1 : 0;
	}

	private function ts(string $v): int {
		if (preg_match('/^\d{9,11}$/', $v)) {
			return (int)$v;
		}
		try {
			return (new DateTimeImmutable($v, $this->calc->tz()))->getTimestamp();
		} catch (\Exception $e) {
			throw new UserError("Cannot read date/time '$v'");
		}
	}

	private function findEmployee(string $ref): ?array {
		$ref = trim($ref);
		if ($ref === '') {
			return null;
		}
		$all = $this->repo->all('employees');
		foreach ($all as $e) {
			if (strcasecmp($e['name'], $ref) === 0 || ($e['uid'] !== '' && strcasecmp($e['uid'], $ref) === 0)) {
				return $e;
			}
		}
		// a PIN identifies someone only if nobody else shares it
		$byPin = array_values(array_filter($all, fn ($e) => $e['pin'] !== '' && $e['pin'] === $ref));
		return count($byPin) === 1 ? $byPin[0] : null;
	}

	private function lookup(string $table, string $ref, bool $create): int {
		if ($ref === '') {
			return 0;
		}
		foreach ($this->repo->all($table) as $r) {
			if (strcasecmp($r['name'], $ref) === 0 || ($table === 'jobs' && strcasecmp($r['code'], $ref) === 0)) {
				return $r['id'];
			}
		}
		if (!$create) {
			return 0;
		}
		return $this->repo->insert($table, $table === 'jobs' ? ['name' => $ref, 'code' => '', 'active' => 1] : ['name' => $ref]);
	}

	/**
	 * Pay-type consistency for an employee record. Volunteers are unpaid (no rate, salary, exemption) and
	 * accrue no leave. FLSA exempt status is only valid for salaried staff (salary basis test).
	 */
	public static function payRules(array $d, array $current = []): array {
		$m = array_merge($current, $d);
		if (!empty($m['volunteer'])) {
			return array_merge($d, ['salaried' => 0, 'ot_exempt' => 0, 'hourly_rate' => 0, 'weekly_salary' => 0, 'volunteer' => 1]);
		}
		if (!empty($m['ot_exempt']) && empty($m['salaried'])) {
			throw new UserError('Overtime-exempt (FLSA) employees must be paid a salary. Choose Salary, or set the status to Non-exempt.');
		}
		return $d;
	}

	/** Insert or update the leave rule of one employee/type. */
	public function saveRule(int $empId, string $type, array $rule): void {
		$d = ['employee_id' => $empId, 'type' => $type, 'method' => $rule['method'] ?? 'none', 'rate' => $rule['rate'] ?? 0, 'annual' => $rule['annual'] ?? 0,
			'cap' => $rule['cap'] ?? 0, 'carry' => $rule['carry'] ?? 0, 'wait_days' => (int)($rule['wait_days'] ?? 0)];
		$ex = $this->repo->firstWhere('leave_rules', [['employee_id', '=', $empId], ['type', '=', $type]]);
		if ($ex) {
			$this->repo->update('leave_rules', $ex['id'], $d);
		} else {
			$this->repo->insert('leave_rules', $d);
		}
	}

	/** @return array{added:int,updated:int,skipped:int,errors:array} */
	public function importRows(string $entity, array $rows): array {
		$res = ['added' => 0, 'updated' => 0, 'skipped' => 0, 'errors' => []];
		if (!in_array($entity, ['employees', 'leave_rules', 'departments', 'jobs', 'shifts', 'holidays', 'punches', 'adjustments', 'tips'], true)) {
			throw new UserError('Unsupported import type.');
		}
		foreach ($rows as $i => $raw) {
			$line = $i + 2;
			try {
				$r = self::norm((array)$raw);
				if (!array_filter($r, fn ($v) => $v !== '' && $v !== null)) {
					continue;
				}
				$this->importOne($entity, $r, $res);
			} catch (UserError $e) {
				$res['errors'][] = ['row' => $line, 'error' => $e->getMessage()];
			}
		}
		return $res;
	}

	private function importOne(string $entity, array $r, array &$res): void {
		switch ($entity) {
			case 'departments':
				$name = $r['name'] ?? '';
				if ($name === '') {
					throw new UserError('name is required');
				}
				if ($this->lookup('departments', $name, false)) {
					$res['skipped']++;
				} else {
					$this->repo->insert('departments', ['name' => $name]);
					$res['added']++;
				}
				return;

			case 'jobs':
				if (($r['name'] ?? '') === '' && ($r['code'] ?? '') === '') {
					throw new UserError('code or name is required');
				}
				$ex = null;
				foreach ($this->repo->all('jobs') as $j) {
					if (($r['code'] ?? '') !== '' ? strcasecmp($j['code'], $r['code']) === 0 : strcasecmp($j['name'], $r['name']) === 0) {
						$ex = $j;
					}
				}
				$d = ['code' => $r['code'] ?? '', 'name' => $r['name'] ?? ($r['code'] ?? ''), 'active' => self::bool($r['active'] ?? '', true)];
				if ($ex) {
					$this->repo->update('jobs', $ex['id'], $d);
					$res['updated']++;
				} else {
					$this->repo->insert('jobs', $d);
					$res['added']++;
				}
				return;

			case 'shifts':
				if (($r['name'] ?? '') === '') {
					throw new UserError('name is required');
				}
				$d = ['name' => $r['name'], 'start_time' => $r['start_time'] ?? ($r['start'] ?? ''), 'end_time' => $r['end_time'] ?? ($r['end'] ?? ''), 'pay_diff' => (float)($r['pay_diff'] ?? 0)];
				$ex = $this->repo->firstWhere('shifts', [['name', '=', $r['name']]]);
				if ($ex) {
					$this->repo->update('shifts', $ex['id'], $d);
					$res['updated']++;
				} else {
					$this->repo->insert('shifts', $d);
					$res['added']++;
				}
				return;

			case 'holidays':
				if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($r['date'] ?? ''))) {
					throw new UserError('date must be YYYY-MM-DD');
				}
				$d = ['date' => $r['date'], 'name' => $r['name'] ?? 'Holiday', 'hours' => (float)(($r['hours'] ?? '') === '' ? 8 : $r['hours']), 'affects_ot' => self::bool($r['affects_ot'] ?? '')];
				$ex = $this->repo->firstWhere('holidays', [['date', '=', $r['date']]]);
				if ($ex) {
					$this->repo->update('holidays', $ex['id'], $d);
					$res['updated']++;
				} else {
					$this->repo->insert('holidays', $d);
					$res['added']++;
				}
				return;

			case 'employees':
				$name = $r['name'] ?? '';
				if ($name === '') {
					throw new UserError('name is required');
				}
				$ex = null;
				foreach ($this->repo->all('employees') as $e) {
					if (($r['uid'] ?? '') !== '' ? $e['uid'] === $r['uid'] : strcasecmp($e['name'], $name) === 0) {
						$ex = $e;
					}
				}
				$d = ['name' => $name];
				foreach (['uid', 'email', 'badge', 'hire_date'] as $k) {
					if (isset($r[$k])) {
						$d[$k] = $r[$k];
					}
				}
				foreach (['hourly_rate', 'weekly_salary'] as $k) {
					if (isset($r[$k]) && $r[$k] !== '') {
						$d[$k] = (float)str_replace(['$', ','], '', (string)$r[$k]);
					}
				}
				foreach (['salaried', 'ot_exempt', 'no_holiday', 'volunteer'] as $k) {
					if (isset($r[$k])) {
						$d[$k] = self::bool($r[$k]);
					}
				}
				if (isset($r['active'])) {
					$d['active'] = self::bool($r['active'], true);
				}
				$d = self::payRules($d, $ex ?: []);
				if (!empty($r['pin'])) {
					if (!preg_match('/^\d{3,10}$/', (string)$r['pin'])) {
						throw new UserError('pin must be 3–10 digits');
					}
					$d['pin'] = (string)$r['pin'];
				}
				if (isset($r['department'])) {
					$d['department_id'] = $this->lookup('departments', $r['department'], true);
				}
				if (isset($r['shift'])) {
					$d['shift_id'] = $this->lookup('shifts', $r['shift'], false);
				}
				if (isset($r['job'])) {
					$d['job_id'] = $this->lookup('jobs', $r['job'], false);
				}
				if ($ex) {
					$this->repo->update('employees', $ex['id'], $d);
					$empId = $ex['id'];
					$res['updated']++;
				} else {
					$d += ['active' => 1, 'pin' => $this->access->randomPin(), 'hire_date' => date('Y-m-d')];
					$empId = $this->repo->insert('employees', $d);
					$res['added']++;
				}
				// optional per-type leave columns, e.g. vacation_method, vacation_annual, personal_grant...
				foreach (array_keys(LeaveLedger::tracked()) as $lt) {
					$rule = [];
					foreach (['method', 'rate', 'annual', 'cap', 'carry', 'wait_days'] as $f) {
						if (isset($r[$lt . '_' . $f]) && $r[$lt . '_' . $f] !== '') {
							$rule[$f] = $f === 'method' ? strtolower((string)$r[$lt . '_' . $f]) : (float)$r[$lt . '_' . $f];
						}
					}
					if ($rule) {
						LeaveLedger::validateRule($rule + ['type' => $lt]);
						$this->saveRule($empId, $lt, $rule);
					}
				}
				return;

			case 'leave_rules':
				$e = $this->findEmployee($r['employee'] ?? ($r['name'] ?? ''));
				if (!$e) {
					throw new UserError('employee not found');
				}
				$type = strtolower((string)($r['type'] ?? ''));
				if (!isset(LeaveLedger::tracked()[$type])) {
					throw new UserError('type must be one of: ' . implode(', ', array_keys(LeaveLedger::tracked())));
				}
				$rule = ['method' => strtolower((string)($r['method'] ?? 'none'))];
				foreach (['rate', 'annual', 'cap', 'carry', 'wait_days'] as $f) {
					$rule[$f] = (float)($r[$f] ?? 0);
				}
				LeaveLedger::validateRule($rule + ['type' => $type]);
				$this->saveRule($e['id'], $type, $rule);
				$res['updated']++;
				return;

			case 'punches':
				$e = $this->findEmployee($r['employee'] ?? ($r['name'] ?? ''));
				if (!$e) {
					throw new UserError('employee not found: ' . ($r['employee'] ?? ($r['name'] ?? '')));
				}
				$in = $this->ts((string)($r['clock_in'] ?? ($r['in'] ?? '')));
				$outRaw = (string)($r['clock_out'] ?? ($r['out'] ?? ''));
				$out = $outRaw === '' ? null : $this->ts($outRaw);
				if ($out !== null && $out <= $in) {
					throw new UserError('clock_out must be after clock_in');
				}
				if ($this->repo->firstWhere('punches', [['employee_id', '=', $e['id']], ['clock_in', '=', $in]])) {
					$res['skipped']++;
					return;
				}
				$this->repo->insert('punches', [
					'employee_id' => $e['id'], 'job_id' => $this->lookup('jobs', (string)($r['job'] ?? ''), false), 'clock_in' => $in, 'clock_out' => $out,
					'note' => $r['note'] ?? '', 'source' => 'import', 'force_ot' => self::bool($r['force_ot'] ?? ''), 'created_by' => 'import', 'edited' => 1, 'edit_reason' => 'CSV import',
				]);
				$res['added']++;
				return;

			case 'adjustments':
				$e = $this->findEmployee($r['employee'] ?? ($r['name'] ?? ''));
				if (!$e) {
					throw new UserError('employee not found');
				}
				$type = strtolower((string)($r['type'] ?? ''));
				if (!isset(LeaveLedger::tracked()[$type])) {
					throw new UserError('type must be one of: ' . implode(', ', array_keys(LeaveLedger::tracked())));
				}
				if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($r['date'] ?? ''))) {
					throw new UserError('date must be YYYY-MM-DD');
				}
				if (!is_numeric($r['hours'] ?? null)) {
					throw new UserError('hours must be a number (negative to deduct)');
				}
				if ($this->repo->firstWhere('adjustments', [['employee_id', '=', $e['id']], ['type', '=', $type], ['date', '=', $r['date']], ['hours', '=', (float)$r['hours']]])) {
					$res['skipped']++;
					return;
				}
				$this->repo->insert('adjustments', ['employee_id' => $e['id'], 'type' => $type, 'date' => $r['date'], 'hours' => (float)$r['hours'], 'note' => $r['note'] ?? '']);
				$res['added']++;
				return;

			case 'tips':
				$e = $this->findEmployee($r['employee'] ?? ($r['name'] ?? ''));
				if (!$e) {
					throw new UserError('employee not found');
				}
				if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($r['date'] ?? ''))) {
					throw new UserError('date must be YYYY-MM-DD');
				}
				$d = ['employee_id' => $e['id'], 'date' => $r['date'], 'cash' => (float)($r['cash'] ?? 0), 'card' => (float)($r['card'] ?? 0), 'paid_out' => (float)($r['paid_out'] ?? 0), 'note' => $r['note'] ?? ''];
				if ($this->repo->firstWhere('tips', [['employee_id', '=', $e['id']], ['date', '=', $d['date']], ['cash', '=', $d['cash']], ['card', '=', $d['card']]])) {
					$res['skipped']++;
					return;
				}
				$this->repo->insert('tips', $d);
				$res['added']++;
				return;
		}
	}
}
