<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use OCA\TimeClock\Db\Repo;

/**
 * Leave ledger: for every leave type the hours/days gained (accrual, grants,
 * adjustments), used, forfeited (caps, year-end carry-over limits) and the
 * running balance, tabulated per leave year. Usage-only types (bereavement,
 * jury duty, unpaid/FMLA) are tracked without a balance.
 */
class LeaveLedger {
	/** key => label, paid (generates paid hours), tracked (has a balance), pay code */
	public const TYPES = [
		'vacation' => ['label' => 'Vacation', 'paid' => true, 'tracked' => true, 'code' => 'VAC'],
		'sick' => ['label' => 'Sick', 'paid' => true, 'tracked' => true, 'code' => 'SICK'],
		'personal' => ['label' => 'Personal', 'paid' => true, 'tracked' => true, 'code' => 'PERS'],
		'floating' => ['label' => 'Floating holiday', 'paid' => true, 'tracked' => true, 'code' => 'FLT'],
		'comp' => ['label' => 'Comp time', 'paid' => true, 'tracked' => true, 'code' => 'COMP'],
		'bereavement' => ['label' => 'Bereavement', 'paid' => true, 'tracked' => false, 'code' => 'OTH'],
		'jury' => ['label' => 'Jury duty', 'paid' => true, 'tracked' => false, 'code' => 'OTH'],
		'unpaid' => ['label' => 'Unpaid / FMLA', 'paid' => false, 'tracked' => false, 'code' => 'UNP'],
	];
	public const METHODS = ['none', 'hourly', 'annual', 'grant'];

	public static function tracked(): array {
		return array_filter(self::TYPES, fn ($t) => $t['tracked']);
	}

	public static function meta(): array {
		$o = [];
		foreach (self::TYPES as $k => $t) {
			$o[] = ['key' => $k] + $t;
		}
		return $o;
	}

	public static function validateRule(array $r): void {
		if (!in_array($r['method'] ?? 'none', self::METHODS, true)) {
			throw new UserError('Accrual method must be one of: ' . implode(', ', self::METHODS));
		}
		foreach (['rate', 'annual', 'cap', 'wait_days'] as $k) {
			if (($r[$k] ?? 0) < 0) {
				throw new UserError("$k cannot be negative");
			}
		}
	}

	public function __construct(
		private Repo $repo,
		private SettingsService $settings,
		private PayCalc $calc,
	) {
	}

	/* ---------------------------- date helpers ---------------------------- */

	private function addDay(string $ymd, int $n = 1): string {
		return gmdate('Y-m-d', strtotime($ymd . ' UTC') + 86400 * $n);
	}

	private function between(string $a, string $b): int {
		return (int)round((strtotime($b . ' UTC') - strtotime($a . ' UTC')) / 86400);
	}

	private function yearStart(): string {
		$md = (string)$this->settings->get()['leave_year_start'];
		return preg_match('/^\d{2}-\d{2}$/', $md) ? $md : '01-01';
	}

	/** Leave year (named by the calendar year it starts in) that contains $ymd. */
	public function leaveYearOf(string $ymd): int {
		$y = (int)substr($ymd, 0, 4);
		return substr($ymd, 5) >= $this->yearStart() ? $y : $y - 1;
	}

	private function boundaryAfter(string $ymd): string {
		$c = substr($ymd, 0, 4) . '-' . $this->yearStart();
		return $c > $ymd ? $c : ((int)substr($ymd, 0, 4) + 1) . '-' . $this->yearStart();
	}

	/** @return string[] dates the request covers on working days that are not holidays */
	public function leaveDates(string $start, string $end): array {
		$s = $this->settings->get();
		$allowed = array_map('intval', array_filter(explode(',', (string)$s['leave_days']), 'strlen'));
		$hol = array_column($this->repo->all('holidays'), 'date');
		$out = [];
		for ($d = $start, $i = 0; $d <= $end && $i < 120; $i++, $d = $this->addDay($d)) {
			if (in_array((int)gmdate('w', strtotime($d . ' UTC')), $allowed, true) && !in_array($d, $hol, true)) {
				$out[] = $d;
			}
		}
		return $out;
	}

	public function rulesFor(int $empId): array {
		$o = [];
		foreach ($this->repo->all('leave_rules', [['employee_id', '=', $empId]]) as $r) {
			$o[$r['type']] = $r;
		}
		return $o;
	}

	/* -------------------------------- ledger -------------------------------- */

	public function compute(array $emp, ?string $asOf = null): array {
		$today = $asOf ?? $this->calc->today();
		$md = $this->yearStart();
		$vol = !empty($emp['volunteer']); // volunteers never accrue leave
		$rules = $vol ? [] : $this->rulesFor((int)$emp['id']);

		$worked = [];
		$first = null;
		$now = time();
		foreach ($this->repo->all('punches', [['employee_id', '=', (int)$emp['id']]], 'clock_in') as $p) {
			if ($p['source'] === 'timeoff') {
				continue;
			}
			$d = $this->calc->fmt($p['clock_in'], 'Y-m-d');
			$first = $first === null || $d < $first ? $d : $first;
			$worked[$d] = ($worked[$d] ?? 0) + (($p['clock_out'] ?? $now) - $p['clock_in']) / 3600;
		}
		$used = array_fill_keys(array_keys(self::TYPES), []);
		$reqType = [];
		foreach ($this->repo->all('timeoff', [['employee_id', '=', (int)$emp['id']]]) as $r) {
			$reqType[$r['id']] = $r['type'];
			if ($r['status'] === 'approved' && isset(self::TYPES[$r['type']]) && !self::TYPES[$r['type']]['paid']) {
				// unpaid leave creates no punches: take it straight from the request
				foreach ($this->leaveDates($r['start_date'], $r['end_date']) as $d) {
					$used[$r['type']][$d] = ($used[$r['type']][$d] ?? 0) + $r['hours_per_day'];
					$first = $first === null || $d < $first ? $d : $first;
				}
			}
		}
		// paid leave is read from the approved time-off punches, so manager edits to them are honoured
		foreach ($this->repo->all('punches', [['employee_id', '=', (int)$emp['id']]], 'clock_in') as $p) {
			if ($p['source'] !== 'timeoff' || $p['clock_out'] === null) {
				continue;
			}
			$t = $reqType[$p['timeoff_id']] ?? 'vacation';
			if (!isset($used[$t])) {
				continue;
			}
			$d = $this->calc->fmt($p['clock_in'], 'Y-m-d');
			$used[$t][$d] = ($used[$t][$d] ?? 0) + ($p['clock_out'] - $p['clock_in']) / 3600;
			$first = $first === null || $d < $first ? $d : $first;
		}
		$adj = [];
		foreach ($vol ? [] : $this->repo->all('adjustments', [['employee_id', '=', (int)$emp['id']]], 'date') as $a) {
			$adj[$a['type']][$a['date']] = ($adj[$a['type']][$a['date']] ?? 0) + $a['hours'];
			$first = $first === null || $a['date'] < $first ? $a['date'] : $first;
		}
		$hire = preg_match('/^\d{4}-\d{2}-\d{2}$/', (string)($emp['hire_date'] ?? '')) ? $emp['hire_date'] : null;
		$start = $hire ?? $first ?? $today;
		if ($first !== null && $first < $start) {
			$start = $first;
		}
		if ($start > $today) {
			$start = $today;
		}

		$out = [];
		foreach (self::TYPES as $type => $meta) {
			if (!$meta['tracked']) {
				$byYear = [];
				foreach ($used[$type] as $d => $h) {
					$y = $this->leaveYearOf($d);
					$byYear[$y] = ($byYear[$y] ?? 0) + $h;
				}
				ksort($byYear);
				$years = [];
				foreach ($byYear as $y => $h) {
					$years[] = ['year' => $y, 'opening' => 0.0, 'accrued' => 0.0, 'adjusted' => 0.0, 'used' => round($h, 2), 'forfeited' => 0.0, 'closing' => null];
				}
				$taken = 0.0;
				$sched = 0.0;
				foreach ($used[$type] as $d => $h) {
					$d > $today ? $sched += $h : $taken += $h;
				}
				$out[$type] = ['tracked' => false, 'balance' => null, 'scheduled' => round($sched, 2), 'taken' => round($taken, 2), 'years' => $years, 'method' => 'none'];
				continue;
			}

			$rule = $rules[$type] ?? ['method' => 'none', 'rate' => 0, 'annual' => 0, 'cap' => 0, 'carry' => 0];
			$method = $rule['method'] ?: 'none';
			$rate = (float)$rule['rate'];
			$annual = (float)$rule['annual'];
			$cap = (float)$rule['cap'];
			$carry = (float)$rule['carry']; // 0 = unlimited, -1 = none, >0 = cap
			$elig = $this->addDay($start, (int)($rule['wait_days'] ?? 0)); // waiting period: nothing accrues before this date
			$bal = 0.0;
			$years = [];
			$yr = ['year' => $this->leaveYearOf($start), 'opening' => 0.0, 'accrued' => 0.0, 'adjusted' => 0.0, 'used' => 0.0, 'forfeited' => 0.0];
			$addGain = function (float $a) use (&$bal, &$yr, $cap) {
				if ($cap > 0) {
					$room = max(0.0, $cap - $bal);
					if ($a > $room) {
						$yr['forfeited'] += $a - $room;
						$a = $room;
					}
				}
				$bal += $a;
				$yr['accrued'] += $a;
			};
			for ($d = $start; $d <= $today; $d = $this->addDay($d)) {
				$boundary = substr($d, 5) === $md;
				if ($d !== $start && $boundary) {
					if ($carry != 0) {
						$allowed = $carry < 0 ? 0.0 : $carry;
						if ($bal > $allowed) {
							$yr['forfeited'] += $bal - $allowed;
							$bal = $allowed;
						}
					}
					$yr['closing'] = $bal;
					$years[] = $yr;
					$yr = ['year' => $this->leaveYearOf($d), 'opening' => $bal, 'accrued' => 0.0, 'adjusted' => 0.0, 'used' => 0.0, 'forfeited' => 0.0];
				}
				if ($d < $elig) {
					// still in the waiting period
				} elseif ($method === 'hourly') {
					$addGain(($worked[$d] ?? 0) * $rate);
				} elseif ($method === 'annual') {
					$addGain($annual / 365);
				} elseif ($method === 'grant') {
					if ($d === $elig) {
						$next = $this->boundaryAfter($d);
						$prev = ($boundary ? $d : (((int)substr($next, 0, 4) - 1) . '-' . $md));
						$frac = $boundary ? 1.0 : $this->between($d, $next) / max(1, $this->between($prev, $next));
						$addGain($annual * $frac);
					} elseif ($boundary && $d !== $start) {
						$addGain($annual);
					}
				}
				if (isset($adj[$type][$d])) {
					$bal += $adj[$type][$d];
					$yr['adjusted'] += $adj[$type][$d];
				}
				if (isset($used[$type][$d])) {
					$bal -= $used[$type][$d];
					$yr['used'] += $used[$type][$d];
				}
			}
			$yr['closing'] = $bal;
			$years[] = $yr;
			$sched = 0.0;
			foreach ($used[$type] as $ud => $uh) {
				if ($ud > $today) {
					$sched += $uh;
				}
			}
			foreach ($years as &$y) {
				foreach (['opening', 'accrued', 'adjusted', 'used', 'forfeited', 'closing'] as $k) {
					$y[$k] = round($y[$k], 2);
				}
			}
			unset($y);
			$out[$type] = ['tracked' => true, 'balance' => round($bal, 2), 'scheduled' => round($sched, 2), 'years' => $years, 'method' => $method];
		}
		return $out;
	}

	/** Compact per-type summary for the current leave year, with day equivalents. */
	public function balances(array $emp, ?string $asOf = null): array {
		$l = $this->compute($emp, $asOf);
		$hpd = max(0.01, (float)$this->settings->get()['hours_per_day']);
		$pending = [];
		foreach ($this->repo->all('timeoff', [['employee_id', '=', (int)$emp['id']], ['status', '=', 'pending']]) as $r) {
			$pending[$r['type']] = ($pending[$r['type']] ?? 0) + $r['hours_total'];
		}
		$thisYear = $this->leaveYearOf($asOf ?? $this->calc->today());
		$types = [];
		foreach (self::TYPES as $k => $meta) {
			$cur = ['opening' => 0.0, 'accrued' => 0.0, 'adjusted' => 0.0, 'used' => 0.0, 'forfeited' => 0.0];
			foreach ($l[$k]['years'] as $y) {
				if ($y['year'] === $thisYear) {
					$cur = $y;
				}
			}
			$gained = $cur['accrued'] + max(0, $cur['adjusted']);
			$usedY = $cur['used'] + max(0, -$cur['adjusted']);
			$types[$k] = [
				'label' => $meta['label'], 'tracked' => $meta['tracked'], 'paid' => $meta['paid'], 'method' => $l[$k]['method'],
				'balance' => $l[$k]['balance'], 'days' => $l[$k]['balance'] === null ? null : round($l[$k]['balance'] / $hpd, 2),
				'pending' => round($pending[$k] ?? 0, 2), 'scheduled' => $l[$k]['scheduled'],
				'opening' => $cur['opening'], 'gained' => round($gained, 2), 'gained_days' => round($gained / $hpd, 2),
				'used' => round($usedY, 2), 'used_days' => round($usedY / $hpd, 2), 'forfeited' => $cur['forfeited'],
			];
		}
		return ['types' => $types, 'hours_per_day' => $hpd, 'leave_year' => $thisYear];
	}
}
