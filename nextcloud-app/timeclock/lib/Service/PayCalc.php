<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use DateTimeImmutable;
use DateTimeZone;
use OCA\TimeClock\Db\Repo;
use OCP\IConfig;

/**
 * Hours / overtime / holiday / cost calculation for one employee over a date range.
 */
class PayCalc {
	public function __construct(
		private Repo $repo,
		private SettingsService $settings,
		private IConfig $config,
	) {
	}

	public function tz(): DateTimeZone {
		$name = $this->settings->get()['timezone'] ?: $this->config->getSystemValueString('default_timezone', 'UTC');
		try {
			return new DateTimeZone($name);
		} catch (\Exception $e) {
			return new DateTimeZone('UTC');
		}
	}

	public function parseDate(string $ymd): DateTimeImmutable {
		$d = DateTimeImmutable::createFromFormat('!Y-m-d', $ymd, $this->tz());
		if (!$d) {
			throw new UserError('Invalid date: ' . $ymd);
		}
		return $d;
	}

	public function today(): string {
		return (new DateTimeImmutable('now', $this->tz()))->format('Y-m-d');
	}

	public function weekStart(string $ymd): string {
		$d = $this->parseDate($ymd);
		$ws = (int)$this->settings->get()['week_start'];
		return $d->modify('-' . ((7 + (int)$d->format('w') - $ws) % 7) . ' days')->format('Y-m-d');
	}

	public function fmt(?int $ts, string $f = 'Y-m-d H:i'): string {
		if ($ts === null) {
			return '';
		}
		return (new DateTimeImmutable('@' . $ts))->setTimezone($this->tz())->format($f);
	}

	public function round(int $ts): int {
		$s = $this->settings->get();
		$m = (int)$s['rounding_minutes'];
		if ($m <= 0) {
			return $ts;
		}
		$step = $m * 60;
		return match ($s['rounding_mode']) {
			'up' => (int)(ceil($ts / $step) * $step),
			'down' => (int)(floor($ts / $step) * $step),
			default => (int)(round($ts / $step) * $step),
		};
	}

	/** Is this date inside a locked pay period? */
	public function isLocked(int $ts): bool {
		$lock = (string)$this->settings->get()['lock_through'];
		return $lock !== '' && $this->fmt($ts, 'Y-m-d') <= $lock;
	}

	/**
	 * @return array{days: array<string,array>, totals: array}
	 */
	public function compute(array $emp, string $from, string $to): array {
		$s = $this->settings->get();
		$tz = $this->tz();
		$f = $this->parseDate($from);
		$t = $this->parseDate($to);
		if ($t < $f) {
			throw new UserError('End date is before start date');
		}
		$ws = (int)$s['week_start'];
		$wkStart = $f->modify('-' . ((7 + (int)$f->format('w') - $ws) % 7) . ' days');
		$wkEnd = $t->modify('+' . (6 - ((7 + (int)$t->format('w') - $ws) % 7)) . ' days')->modify('+1 day');

		$days = [];
		for ($d = $wkStart; $d < $wkEnd; $d = $d->modify('+1 day')) {
			$days[$d->format('Y-m-d')] = ['work' => 0, 'forced' => 0, 'leave' => array_fill_keys(array_keys(LeaveLedger::TYPES), 0), 'punches' => 0];
		}

		$leaveType = [];
		foreach ($this->repo->all('timeoff', [['employee_id', '=', (int)$emp['id']]]) as $r) {
			$leaveType[$r['id']] = $r['type'];
		}

		$punches = $this->repo->all('punches', [
			['employee_id', '=', (int)$emp['id']],
			['clock_in', '>=', $wkStart->getTimestamp() - 86400],
			['clock_in', '<', $wkEnd->getTimestamp()],
		], 'clock_in');

		$now = time();
		$open = false;
		foreach ($punches as $p) {
			$in = $this->round((int)$p['clock_in']);
			if ($p['clock_out'] === null) {
				$open = true;
				$out = $now;
			} else {
				$out = $this->round((int)$p['clock_out']);
			}
			if ($out <= $in) {
				continue;
			}
			$isLeave = $p['source'] === 'timeoff';
			$ltype = $isLeave ? ($leaveType[$p['timeoff_id']] ?? 'vacation') : '';
			$cur = $in;
			while ($cur < $out) {
				$d = (new DateTimeImmutable('@' . $cur))->setTimezone($tz);
				$next = $d->setTime(0, 0)->modify('+1 day')->getTimestamp();
				$segEnd = min($out, $next);
				$key = $d->format('Y-m-d');
				if (isset($days[$key])) {
					if ($isLeave) {
						$days[$key]['leave'][$ltype] = ($days[$key]['leave'][$ltype] ?? 0) + $segEnd - $cur;
					} else {
						$days[$key][$p['force_ot'] ? 'forced' : 'work'] += $segEnd - $cur;
					}
					$days[$key]['punches']++;
				}
				$cur = $segEnd;
			}
		}

		$holidays = [];
		foreach ($this->repo->all('holidays') as $h) {
			$holidays[$h['date']] = $h;
		}

		$shift = $emp['shift_id'] ? $this->repo->one('shifts', (int)$emp['shift_id']) : null;
		$diff = $shift ? (float)$shift['pay_diff'] : 0.0;
		$rate = (float)$emp['hourly_rate'];
		$volunteer = !empty($emp['volunteer']);
		$salaried = !$volunteer && (bool)$emp['salaried'];
		// FLSA: exempt staff are never paid overtime. Volunteers are unpaid, so no pay buckets apply to their hours.
		$exempt = $volunteer || (bool)$emp['ot_exempt'];
		$d1 = (float)$s['daily_ot1'] > 0 ? (float)$s['daily_ot1'] : INF;
		$d2 = (float)$s['daily_ot2'] > 0 ? (float)$s['daily_ot2'] : INF;
		$wlim = (float)$s['weekly_ot'] > 0 ? (float)$s['weekly_ot'] : INF;
		$breakOn = (bool)$s['break_auto'];
		$minPaid = (float)$s['min_paid_hours'];
		$holMult = (float)$s['holiday_mult'];
		$hire = (string)($emp['hire_date'] ?? '');

		$keys = ['reg', 'ot', 'dt', 'holiday', 'leave', 'vac', 'sick', 'pers', 'oth', 'callin', 'hol_worked', 'hol_prem', 'forced', 'total', 'cost'];
		$rows = [];
		$tot = array_fill_keys($keys, 0.0);
		$tot['days_worked'] = 0;
		foreach (array_chunk(array_keys($days), 7) as $week) {
			$weekReg = 0.0;
			$daysWorkedBefore = 0;
			foreach ($week as $i => $key) {
				$day = $days[$key];
				$w = $day['work'] / 3600;
				if ($breakOn && ($w + $day['forced'] / 3600) > (float)$s['break_after_hours']) {
					$w = max(0.0, $w - (int)$s['break_minutes'] / 60);
				}
				$forced = $day['forced'] / 3600;
				$vac = $day['leave']['vacation'] / 3600;
				$sick = $day['leave']['sick'] / 3600;
				$pers = $day['leave']['personal'] / 3600;
				$oth = ($day['leave']['floating'] + $day['leave']['comp'] + $day['leave']['bereavement'] + $day['leave']['jury']) / 3600;
				$leave = $vac + $sick + $pers + $oth;
				$h = $holidays[$key] ?? null;
				$hol = 0.0;
				if ($h && !$salaried && !$volunteer && !$emp['no_holiday']) {
					$eligible = true;
					if ((int)$s['holiday_min_days'] > 0 && $hire !== '') {
						$eligible = (strtotime($key . ' UTC') - strtotime($hire . ' UTC')) / 86400 >= (int)$s['holiday_min_days'];
					}
					$hol = $eligible ? (float)$h['hours'] : 0.0;
				}
				$worked = ($w + $forced) > 0;

				$callin = 0.0;
				if ($minPaid > 0 && $worked && ($w + $forced) < $minPaid && !$exempt && !$salaried) {
					$callin = $minPaid - ($w + $forced);
				}

				$reg = $ot = $dt = 0.0;
				if ($exempt) {
					$reg = $w;
				} elseif ($s['seventh_day_ot'] && $i === 6 && $daysWorkedBefore === 6 && $w > 0) {
					$ot = min($w, 8.0);
					$dt = max(0.0, $w - 8.0);
				} else {
					$reg = min($w, $d1);
					$ot = max(0.0, min($w, $d2) - $d1);
					$dt = max(0.0, $w - $d2);
				}
				if (!$exempt) {
					$regBefore = $reg;
					$holOt = ($h && $h['affects_ot']) ? $hol : 0.0;
					$over = max(0.0, $weekReg + $reg + $holOt - $wlim);
					$move = min($reg, $over);
					$reg -= $move;
					$ot += $move;
					$weekReg += $regBefore + $holOt;
					$ot += $forced;
				} else {
					$reg += $forced;
				}
				if ($worked) {
					$daysWorkedBefore++;
				}

				if ($key >= $from && $key <= $to) {
					$holWorked = $h ? ($w + $forced) : 0.0;
					$prem = ($h && !$salaried && !$volunteer && $holMult > 1) ? $holWorked * $rate * ($holMult - 1) : 0.0;
					$total = $reg + $ot + $dt + $hol + $leave + $callin;
					// salaried non-exempt: the salary covers the regular hours; overtime is paid on top at the
					// regular-rate equivalent (weekly salary / overtime threshold)
					$eq = (float)$emp['weekly_salary'] / ($wlim < INF ? $wlim : 40.0);
					$cost = $volunteer ? 0.0 : ($salaried
						? (float)$emp['weekly_salary'] / 7 + $ot * $eq * (float)$s['ot_mult'] + $dt * $eq * (float)$s['dt_mult']
						: $reg * $rate + $ot * $rate * (float)$s['ot_mult'] + $dt * $rate * (float)$s['dt_mult'] + ($hol + $leave + $callin) * $rate + ($reg + $ot + $dt) * $diff + $prem);
					$vals = ['reg' => $reg, 'ot' => $ot, 'dt' => $dt, 'holiday' => $hol, 'leave' => $leave, 'vac' => $vac, 'sick' => $sick, 'pers' => $pers, 'oth' => $oth, 'callin' => $callin, 'hol_worked' => $holWorked, 'hol_prem' => $prem, 'forced' => $forced, 'total' => $total, 'cost' => $cost];
					$row = ['date' => $key, 'holiday_name' => $h['name'] ?? '', 'punches' => $day['punches']];
					foreach ($vals as $k => $v) {
						$row[$k] = round($v, 2);
						$tot[$k] += $row[$k];
					}
					$rows[$key] = $row;
					if ($worked) {
						$tot['days_worked']++;
					}
				}
			}
		}
		foreach ($tot as $k => $v) {
			$tot[$k] = $k === 'days_worked' ? $v : round($v, 2);
		}
		$tot['open'] = $open;
		return ['days' => $rows, 'totals' => $tot];
	}
}
