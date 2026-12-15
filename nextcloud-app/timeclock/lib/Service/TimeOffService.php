<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use DateTimeImmutable;
use OCA\TimeClock\Db\Repo;

class TimeOffService {
	public function __construct(
		private Repo $repo,
		private SettingsService $settings,
		private PayCalc $calc,
		private LeaveLedger $ledger,
		private ClockService $clock,
	) {
	}

	private function leaveDates(string $start, string $end): array {
		return $this->ledger->leaveDates($start, $end);
	}

	public function request(array $emp, string $type, string $start, string $end, float $hoursPerDay, string $note, string $actor): array {
		if (!empty($emp['volunteer'])) {
			throw new UserError('Volunteers do not accrue or take paid leave.');
		}
		if (!isset(LeaveLedger::TYPES[$type])) {
			throw new UserError('Invalid time off type.');
		}
		if ($hoursPerDay <= 0 || $hoursPerDay > 24) {
			throw new UserError('Hours per day must be between 0 and 24.');
		}
		$dates = $this->leaveDates($start, $end);
		if (!$dates) {
			throw new UserError('No working days in that date range.');
		}
		$total = count($dates) * $hoursPerDay;
		if (LeaveLedger::TYPES[$type]['tracked']) {
			$b = $this->ledger->balances($emp)['types'][$type];
			$avail = $b['balance'] - $b['pending'] - $b['scheduled'];
			if ($avail < $total) {
				throw new UserError(sprintf('Not enough %s balance (%.2f h available, %.2f h requested).', $type, $avail, $total));
			}
		}
		$id = $this->repo->insert('timeoff', [
			'employee_id' => $emp['id'], 'type' => $type, 'start_date' => $start, 'end_date' => $end,
			'hours_per_day' => $hoursPerDay, 'hours_total' => $total, 'status' => 'pending',
			'note' => mb_substr($note, 0, 250), 'created' => time(),
		]);
		$this->clock->audit($actor, 'timeoff_request', $emp['id'], "$type $start..$end ({$total}h)");
		if ($this->settings->get()['alert_on_timeoff']) {
			$this->clock->alert('Time off request: ' . $emp['name'], sprintf("%s requested %s from %s to %s (%.2f hours).\n%s", $emp['name'], $type, $start, $end, $total, $note));
		}
		return $this->repo->one('timeoff', $id);
	}

	public function decide(int $id, bool $approve, string $actor): array {
		$r = $this->repo->one('timeoff', $id);
		if (!$r || $r['status'] !== 'pending') {
			throw new UserError('Request not found or already decided.', 404);
		}
		$emp = $this->repo->one('employees', $r['employee_id']);
		if ($approve) {
			$dates = $this->leaveDates($r['start_date'], $r['end_date']);
			$tz = $this->calc->tz();
			$time = (string)$this->settings->get()['leave_start_time'];
			foreach (!LeaveLedger::TYPES[$r['type']]['paid'] ? [] : $dates as $d) {
				$in = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $d . ' ' . $time, $tz);
				$ts = $in ? $in->getTimestamp() : $this->calc->parseDate($d)->getTimestamp() + 32400;
				$this->repo->insert('punches', [
					'employee_id' => $r['employee_id'], 'job_id' => 0, 'clock_in' => $ts,
					'clock_out' => $ts + (int)round($r['hours_per_day'] * 3600), 'note' => LeaveLedger::TYPES[$r['type']]['label'] . ' (approved time off)',
					'source' => 'timeoff', 'timeoff_id' => $id, 'created_by' => $actor,
				]);
			}
		}
		$this->repo->update('timeoff', $id, ['status' => $approve ? 'approved' : 'denied', 'decided_by' => $actor, 'decided_at' => time()]);
		$this->clock->audit($actor, $approve ? 'timeoff_approve' : 'timeoff_deny', $r['employee_id'], "#$id");
		return $this->repo->one('timeoff', $id);
	}

	/** Cancel (delete) a request; approved ones also lose their generated punches. */
	public function cancel(int $id, string $actor): void {
		$r = $this->repo->one('timeoff', $id);
		if (!$r) {
			return;
		}
		$this->repo->deleteWhere('punches', 'timeoff_id', $id);
		$this->repo->delete('timeoff', $id);
		$this->clock->audit($actor, 'timeoff_cancel', $r['employee_id'], "#$id {$r['status']}");
	}
}
