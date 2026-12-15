<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use OCA\TimeClock\Db\Repo;

class ReportService {
	public const TYPES = [
		'payperiod' => 'Payroll register (by pay code)',
		'summary' => 'Payroll summary (hours & cost)',
		'timecard' => 'Timecards (printable)',
		'overtime' => 'Overtime analysis',
		'holiday' => 'Holiday pay',
		'ledger' => 'Leave ledger by year (gained / used / forfeited)',
		'exceptions' => 'Exceptions & edits',
		'daily' => 'Daily hours detail',
		'punchcard' => 'Detailed punchcard',
		'attendance' => 'Attendance summary',
		'tardy' => 'Tardy / late arrivals',
		'jobcost' => 'Job cost',
		'department' => 'Department cost',
		'whosin' => 'Who is in now',
		'missed' => 'Missed punches (open too long)',
		'tips' => 'Tip diary',
		'leave' => 'Leave balances (gained & used this leave year)',
		'audit' => 'Audit trail',
	];

	public function __construct(
		private Repo $repo,
		private PayCalc $calc,
		private SettingsService $settings,
		private ClockService $clock,
		private LeaveLedger $ledger,
	) {
	}

	private function employees(array $p): array {
		$w = [];
		if (!empty($p['employee_id'])) {
			$w[] = ['id', '=', (int)$p['employee_id']];
		}
		if (!empty($p['department_id'])) {
			$w[] = ['department_id', '=', (int)$p['department_id']];
		}
		$list = $this->repo->all('employees', $w, 'name');
		$showAll = !empty($p['inactive']) || !$this->settings->get()['hide_inactive'];
		return array_values(array_filter($list, fn ($e) => $e['active'] || !empty($p['employee_id']) || $showAll));
	}

	private function dept(int $id, array &$cache): string {
		if (!$id) {
			return '';
		}
		return $cache[$id] ??= ($this->repo->one('departments', $id)['name'] ?? '');
	}

	/** Human label for how an employee is paid: FLSA status + pay basis, or volunteer. */
	public static function payClass(array $e): string {
		if (!empty($e['volunteer'])) {
			return 'Volunteer (unpaid)';
		}
		return ($e['salaried'] ? 'Salary' : 'Hourly') . ($e['ot_exempt'] ? ' · exempt' : ' · non-exempt');
	}

	public function run(string $type, array $p): array {
		if (!isset(self::TYPES[$type])) {
			throw new UserError('Unknown report', 404);
		}
		$from = $p['from'] ?? $this->calc->weekStart($this->calc->today());
		$to = $p['to'] ?? $this->calc->today();
		$this->calc->parseDate($from);
		$this->calc->parseDate($to);
		$fromTs = $this->calc->parseDate($from)->getTimestamp();
		$toTs = $this->calc->parseDate($to)->modify('+1 day')->getTimestamp();
		$emps = $this->employees($p);
		$empById = [];
		foreach ($this->repo->all('employees') as $e) {
			$empById[$e['id']] = $e;
		}
		$dc = [];
		$cols = [];
		$rows = [];
		$title = self::TYPES[$type] . " ($from – $to)";

		switch ($type) {
			case 'summary':
			case 'department':
				$cols = [['employee', 'Employee'], ['department', 'Department'], ['class', 'Pay class'], ['reg', 'Regular', 1], ['ot', 'Overtime', 1], ['dt', 'Double time', 1], ['callin', 'Min. pay', 1], ['holiday', 'Holiday', 1], ['leave', 'Time off', 1], ['total', 'Total hrs', 1], ['rate', 'Rate'], ['cost', 'Gross cost', 1]];
				foreach ($emps as $e) {
					$t = $this->calc->compute($e, $from, $to)['totals'];
					$rows[] = ['employee' => $e['name'], 'department' => $this->dept($e['department_id'], $dc), 'class' => self::payClass($e), 'reg' => $t['reg'], 'ot' => $t['ot'], 'dt' => $t['dt'], 'callin' => $t['callin'], 'holiday' => $t['holiday'], 'leave' => $t['leave'], 'total' => $t['total'], 'rate' => !empty($e['volunteer']) ? 'volunteer' : ($e['salaried'] ? 'salary ' . $e['weekly_salary'] . '/wk' : $e['hourly_rate']), 'cost' => $t['cost']];
				}
				if ($type === 'department') {
					$g = [];
					foreach ($rows as $r) {
						$k = $r['department'] ?: '(none)';
						$g[$k] ??= ['department' => $k, 'employees' => 0, 'total' => 0.0, 'cost' => 0.0];
						$g[$k]['employees']++;
						$g[$k]['total'] += $r['total'];
						$g[$k]['cost'] += $r['cost'];
					}
					$cols = [['department', 'Department'], ['employees', 'Employees', 1], ['total', 'Total hrs', 1], ['cost', 'Gross cost', 1]];
					$rows = array_values($g);
				}
				break;

			case 'daily':
				$cols = [['employee', 'Employee'], ['date', 'Date'], ['reg', 'Regular', 1], ['ot', 'Overtime', 1], ['dt', 'Double time', 1], ['holiday', 'Holiday', 1], ['vac', 'Vacation', 1], ['sick', 'Sick', 1], ['pers', 'Personal', 1], ['oth', 'Other leave', 1], ['total', 'Total', 1], ['cost', 'Cost', 1], ['note', 'Note']];
				foreach ($emps as $e) {
					foreach ($this->calc->compute($e, $from, $to)['days'] as $d) {
						if ($d['total'] > 0 || $d['punches']) {
							$rows[] = ['employee' => $e['name'], 'date' => $d['date'], 'reg' => $d['reg'], 'ot' => $d['ot'], 'dt' => $d['dt'], 'holiday' => $d['holiday'], 'vac' => $d['vac'], 'sick' => $d['sick'], 'pers' => $d['pers'], 'oth' => $d['oth'], 'total' => $d['total'], 'cost' => $d['cost'], 'note' => $d['holiday_name']];
						}
					}
				}
				break;

			case 'punchcard':
				$cols = [['employee', 'Employee'], ['in', 'Clock in'], ['out', 'Clock out'], ['hours', 'Hours', 1], ['job', 'Job'], ['source', 'Source'], ['note', 'Note'], ['flags', 'Flags']];
				foreach ($emps as $e) {
					foreach ($this->repo->all('punches', [['employee_id', '=', $e['id']], ['clock_in', '>=', $fromTs], ['clock_in', '<', $toTs]], 'clock_in') as $x) {
						$end = $x['clock_out'] ?? time();
						$flags = array_filter([$x['clock_out'] === null ? 'OPEN' : '', $x['force_ot'] ? 'forced OT' : '', $x['edited'] ? 'edited' : '']);
						$rows[] = ['employee' => $e['name'], 'in' => $this->calc->fmt($x['clock_in']), 'out' => $this->calc->fmt($x['clock_out']), 'hours' => round(($end - $x['clock_in']) / 3600, 2), 'job' => $this->clock->jobName($x['job_id']), 'source' => $x['source'], 'note' => trim($x['note'] . ' ' . $x['out_note']), 'flags' => implode(', ', $flags)];
					}
				}
				break;

			case 'attendance':
				$cols = [['employee', 'Employee'], ['days', 'Days worked', 1], ['total', 'Total hrs', 1], ['avg', 'Avg hrs/day'], ['late', 'Late arrivals', 1]];
				$late = $this->tardyRows($emps, $fromTs, $toTs);
				foreach ($emps as $e) {
					$t = $this->calc->compute($e, $from, $to)['totals'];
					$rows[] = ['employee' => $e['name'], 'days' => $t['days_worked'], 'total' => $t['total'], 'avg' => $t['days_worked'] ? round($t['total'] / $t['days_worked'], 2) : 0, 'late' => count(array_filter($late, fn ($l) => $l['employee'] === $e['name']))];
				}
				break;

			case 'tardy':
				$cols = [['employee', 'Employee'], ['date', 'Date'], ['shift', 'Shift start'], ['in', 'Clocked in'], ['late', 'Minutes late', 1]];
				$rows = $this->tardyRows($emps, $fromTs, $toTs);
				break;

			case 'jobcost':
				$cols = [['job', 'Job'], ['employee', 'Employee'], ['hours', 'Hours', 1], ['cost', 'Est. cost (base rate)', 1]];
				$g = [];
				foreach ($emps as $e) {
					foreach ($this->repo->all('punches', [['employee_id', '=', $e['id']], ['clock_in', '>=', $fromTs], ['clock_in', '<', $toTs]]) as $x) {
						if ($x['source'] === 'timeoff') {
							continue;
						}
						$h = (($x['clock_out'] ?? time()) - $x['clock_in']) / 3600;
						$k = ($this->clock->jobName($x['job_id']) ?: '(no job)') . '|' . $e['name'];
						$g[$k] ??= ['job' => explode('|', $k)[0], 'employee' => $e['name'], 'hours' => 0.0, 'cost' => 0.0];
						$g[$k]['hours'] += $h;
						$g[$k]['cost'] += $h * $e['hourly_rate'];
					}
				}
				ksort($g);
				foreach ($g as $r) {
					$rows[] = ['job' => $r['job'], 'employee' => $r['employee'], 'hours' => round($r['hours'], 2), 'cost' => round($r['cost'], 2)];
				}
				break;

			case 'whosin':
				$cols = [['employee', 'Employee'], ['status', 'Status'], ['since', 'Since'], ['job', 'Job'], ['elapsed', 'Hours on clock']];
				$title = 'Who is in now';
				foreach ($emps as $e) {
					$o = $this->repo->openPunch($e['id']);
					$rows[] = ['employee' => $e['name'], 'status' => $o ? 'IN' : 'out', 'since' => $o ? $this->calc->fmt($o['clock_in']) : '', 'job' => $o ? $this->clock->jobName($o['job_id']) : '', 'elapsed' => $o ? round((time() - $o['clock_in']) / 3600, 2) : ''];
				}
				break;

			case 'missed':
				$cols = [['employee', 'Employee'], ['in', 'Clocked in'], ['hours', 'Hours open', 1], ['job', 'Job']];
				$lim = (float)$this->settings->get()['missed_punch_hours'];
				foreach ($emps as $e) {
					$o = $this->repo->openPunch($e['id']);
					if ($o && (time() - $o['clock_in']) / 3600 >= $lim) {
						$rows[] = ['employee' => $e['name'], 'in' => $this->calc->fmt($o['clock_in']), 'hours' => round((time() - $o['clock_in']) / 3600, 2), 'job' => $this->clock->jobName($o['job_id'])];
					}
				}
				break;

			case 'tips':
				$cols = [['employee', 'Employee'], ['date', 'Date'], ['cash', 'Cash tips', 1], ['card', 'Card tips', 1], ['paid_out', 'Tips paid out', 1], ['net', 'Net tips', 1], ['note', 'Note']];
				foreach ($emps as $e) {
					foreach ($this->repo->all('tips', [['employee_id', '=', $e['id']], ['date', '>=', $from], ['date', '<=', $to]], 'date') as $t) {
						$rows[] = ['employee' => $e['name'], 'date' => $t['date'], 'cash' => $t['cash'], 'card' => $t['card'], 'paid_out' => $t['paid_out'], 'net' => round($t['cash'] + $t['card'] - $t['paid_out'], 2), 'note' => $t['note']];
					}
				}
				break;

			case 'leave':
				$cols = [['employee', 'Employee'], ['type', 'Leave type'], ['opening', 'Carried in (h)'], ['gained', 'Gained (h)', 1], ['gained_days', 'Gained (days)', 1], ['used', 'Used (h)', 1], ['used_days', 'Used (days)', 1], ['forfeited', 'Forfeited (h)', 1], ['balance', 'Balance (h)'], ['days', 'Balance (days)'], ['scheduled', 'Scheduled (h)', 1], ['pending', 'Pending (h)', 1]];
				foreach ($emps as $e) {
					$b = $this->ledger->balances($e);
					foreach ($b['types'] as $k => $t) {
						if (!$t['tracked'] && $t['used'] == 0 && $t['scheduled'] == 0 && $t['pending'] == 0) {
							continue;
						}
						if ($t['tracked'] && $t['method'] === 'none' && $t['balance'] == 0 && $t['used'] == 0 && $t['gained'] == 0 && $t['pending'] == 0 && $t['scheduled'] == 0) {
							continue;
						}
						$rows[] = ['employee' => $e['name'], 'type' => $t['label'], 'opening' => $t['opening'], 'gained' => $t['gained'], 'gained_days' => $t['gained_days'], 'used' => $t['used'], 'used_days' => $t['used_days'], 'forfeited' => $t['forfeited'], 'balance' => $t['balance'], 'days' => $t['days'], 'scheduled' => $t['scheduled'], 'pending' => $t['pending']];
					}
				}
				break;

			case 'ledger':
				$hpd = max(0.01, (float)$this->settings->get()['hours_per_day']);
				$cols = [['employee', 'Employee'], ['type', 'Type'], ['year', 'Leave year'], ['opening', 'Opening (h)'], ['accrued', 'Accrued (h)', 1], ['adjusted', 'Adjusted (h)', 1], ['used', 'Used (h)', 1], ['forfeited', 'Forfeited (h)', 1], ['closing', 'Closing (h)'], ['days', 'Closing (days)']];
				$y1 = $this->ledger->leaveYearOf($from);
				$y2 = $this->ledger->leaveYearOf($to);
				foreach ($emps as $e) {
					$l = $this->ledger->compute($e);
					foreach (array_keys(LeaveLedger::TYPES) as $type) {
						foreach ($l[$type]['years'] as $y) {
							if ($y['year'] >= $y1 && $y['year'] <= $y2) {
								$rows[] = ['employee' => $e['name'], 'type' => LeaveLedger::TYPES[$type]['label'], 'year' => $y['year'], 'opening' => $y['opening'], 'accrued' => $y['accrued'], 'adjusted' => $y['adjusted'], 'used' => $y['used'], 'forfeited' => $y['forfeited'], 'closing' => $y['closing'], 'days' => $y['closing'] === null ? null : round($y['closing'] / $hpd, 2)];
							}
						}
					}
				}
				break;

			case 'payperiod':
				$cols = [['employee', 'Employee'], ['code', 'ID'], ['class', 'Pay class'], ['reg', 'REG', 1], ['ot', 'OT', 1], ['dt', 'DT', 1], ['callin', 'MIN', 1], ['holiday', 'HOL', 1], ['hol_worked', 'HOL worked', 1], ['vac', 'VAC', 1], ['sick', 'SICK', 1], ['pers', 'PERS', 1], ['oth', 'OTH (float/comp/other)', 1], ['total', 'Paid hrs', 1], ['hol_prem', 'Holiday premium $', 1], ['cost', 'Gross $', 1]];
				foreach ($emps as $e) {
					$t = $this->calc->compute($e, $from, $to)['totals'];
					$rows[] = ['employee' => $e['name'], 'code' => $e['uid'] ?: $e['id'], 'class' => self::payClass($e), 'reg' => $t['reg'], 'ot' => $t['ot'], 'dt' => $t['dt'], 'callin' => $t['callin'], 'holiday' => $t['holiday'], 'hol_worked' => $t['hol_worked'], 'vac' => $t['vac'], 'sick' => $t['sick'], 'pers' => $t['pers'], 'oth' => $t['oth'], 'total' => $t['total'], 'hol_prem' => $t['hol_prem'], 'cost' => $t['cost']];
				}
				break;

			case 'overtime':
				$cols = [['employee', 'Employee'], ['reg', 'Regular', 1], ['ot', 'OT', 1], ['dt', 'DT', 1], ['forced', 'Forced OT', 1], ['pct', 'OT % of hours'], ['premium', 'OT premium $', 1]];
				$otm = (float)$this->settings->get()['ot_mult'];
				$dtm = (float)$this->settings->get()['dt_mult'];
				foreach ($emps as $e) {
					$t = $this->calc->compute($e, $from, $to)['totals'];
					$worked = $t['reg'] + $t['ot'] + $t['dt'];
					$rows[] = ['employee' => $e['name'], 'reg' => $t['reg'], 'ot' => $t['ot'], 'dt' => $t['dt'], 'forced' => $t['forced'], 'pct' => $worked > 0 ? round(($t['ot'] + $t['dt']) / $worked * 100, 1) . '%' : '0%', 'premium' => $e['salaried'] ? 0 : round($t['ot'] * $e['hourly_rate'] * ($otm - 1) + $t['dt'] * $e['hourly_rate'] * ($dtm - 1), 2)];
				}
				break;

			case 'holiday':
				$cols = [['employee', 'Employee'], ['date', 'Date'], ['holiday', 'Holiday'], ['paid', 'Holiday pay hrs', 1], ['worked', 'Hours worked', 1], ['premium', 'Premium $', 1], ['pay', 'Holiday pay $', 1], ['note', 'Note']];
				foreach ($emps as $e) {
					foreach ($this->calc->compute($e, $from, $to)['days'] as $d) {
						if ($d['holiday_name'] === '') {
							continue;
						}
						$note = $e['salaried'] ? 'salaried' : ($e['no_holiday'] ? 'not eligible' : ($d['holiday'] <= 0 ? 'not yet eligible' : ''));
						$rows[] = ['employee' => $e['name'], 'date' => $d['date'], 'holiday' => $d['holiday_name'], 'paid' => $d['holiday'], 'worked' => $d['hol_worked'], 'premium' => $d['hol_prem'], 'pay' => round($d['holiday'] * $e['hourly_rate'] + $d['hol_prem'], 2), 'note' => $note];
					}
				}
				break;

			case 'timecard':
				$cols = [['employee', 'Employee'], ['date', 'Date'], ['times', 'Punches'], ['reg', 'Reg', 1], ['ot', 'OT', 1], ['dt', 'DT', 1], ['holiday', 'Hol', 1], ['leave', 'Leave', 1], ['total', 'Total', 1], ['note', 'Notes']];
				foreach ($emps as $e) {
					$by = [];
					foreach ($this->repo->all('punches', [['employee_id', '=', $e['id']], ['clock_in', '>=', $fromTs], ['clock_in', '<', $toTs]], 'clock_in') as $x) {
						$day = $this->calc->fmt($x['clock_in'], 'Y-m-d');
						$by[$day][] = $this->calc->fmt($x['clock_in'], 'H:i') . '–' . ($x['clock_out'] ? $this->calc->fmt($x['clock_out'], 'H:i') : 'OPEN') . ($x['source'] === 'timeoff' ? ' (leave)' : '');
					}
					foreach ($this->calc->compute($e, $from, $to)['days'] as $d) {
						if ($d['total'] > 0 || isset($by[$d['date']])) {
							$rows[] = ['employee' => $e['name'], 'date' => $d['date'], 'times' => implode('; ', $by[$d['date']] ?? []), 'reg' => $d['reg'], 'ot' => $d['ot'], 'dt' => $d['dt'], 'holiday' => $d['holiday'], 'leave' => $d['leave'], 'total' => $d['total'], 'note' => $d['holiday_name']];
						}
					}
				}
				break;

			case 'exceptions':
				$cols = [['employee', 'Employee'], ['date', 'Date'], ['issue', 'Issue'], ['detail', 'Detail']];
				$lim = (float)$this->settings->get()['missed_punch_hours'];
				foreach ($emps as $e) {
					foreach ($this->repo->all('punches', [['employee_id', '=', $e['id']], ['clock_in', '>=', $fromTs], ['clock_in', '<', $toTs]], 'clock_in') as $x) {
						$d = $this->calc->fmt($x['clock_in'], 'Y-m-d');
						$hrs = (($x['clock_out'] ?? time()) - $x['clock_in']) / 3600;
						if ($x['clock_out'] === null && $hrs >= $lim) {
							$rows[] = ['employee' => $e['name'], 'date' => $d, 'issue' => 'Missed clock-out', 'detail' => 'Open for ' . round($hrs, 1) . ' h'];
						} elseif ($hrs > 12 && $x['source'] !== 'timeoff') {
							$rows[] = ['employee' => $e['name'], 'date' => $d, 'issue' => 'Very long shift', 'detail' => round($hrs, 1) . ' h'];
						}
						if ($x['edited']) {
							$rows[] = ['employee' => $e['name'], 'date' => $d, 'issue' => 'Edited / manual punch', 'detail' => trim($x['source'] . ': ' . $x['edit_reason'])];
						}
						if ($x['force_ot']) {
							$rows[] = ['employee' => $e['name'], 'date' => $d, 'issue' => 'Forced overtime', 'detail' => round($hrs, 2) . ' h'];
						}
					}
				}
				usort($rows, fn ($a, $b) => [$a['employee'], $a['date']] <=> [$b['employee'], $b['date']]);
				break;

			case 'audit':
				$cols = [['ts', 'When'], ['actor', 'By'], ['action', 'Action'], ['employee', 'Employee'], ['detail', 'Detail']];
				$w = [['ts', '>=', $fromTs], ['ts', '<', $toTs]];
				if (!empty($p['employee_id'])) {
					$w[] = ['employee_id', '=', (int)$p['employee_id']];
				}
				foreach ($this->repo->all('audit', $w, 'ts', true, 2000) as $a) {
					$rows[] = ['ts' => $this->calc->fmt($a['ts'], 'Y-m-d H:i:s'), 'actor' => $a['actor'], 'action' => $a['action'], 'employee' => $empById[$a['employee_id']]['name'] ?? '', 'detail' => $a['detail']];
				}
				break;
		}
		return ['type' => $type, 'title' => $title, 'columns' => $cols, 'rows' => $rows];
	}

	private function tardyRows(array $emps, int $fromTs, int $toTs): array {
		$grace = (int)$this->settings->get()['tardy_grace'];
		$rows = [];
		foreach ($emps as $e) {
			$shift = $e['shift_id'] ? $this->repo->one('shifts', (int)$e['shift_id']) : null;
			if (!$shift || !preg_match('/^(\d{1,2}):(\d{2})$/', (string)$shift['start_time'], $m)) {
				continue;
			}
			$seen = [];
			foreach ($this->repo->all('punches', [['employee_id', '=', $e['id']], ['clock_in', '>=', $fromTs], ['clock_in', '<', $toTs], ['source', '!=', 'timeoff']], 'clock_in') as $x) {
				$d = $this->calc->fmt($x['clock_in'], 'Y-m-d');
				if (isset($seen[$d])) {
					continue; // only the first punch of the day counts
				}
				$seen[$d] = 1;
				$start = $this->calc->parseDate($d)->setTime((int)$m[1], (int)$m[2])->getTimestamp();
				$late = (int)floor(($x['clock_in'] - $start) / 60);
				if ($late > $grace) {
					$rows[] = ['employee' => $e['name'], 'date' => $d, 'shift' => $shift['start_time'], 'in' => $this->calc->fmt($x['clock_in'], 'H:i'), 'late' => $late];
				}
			}
		}
		return $rows;
	}
}
