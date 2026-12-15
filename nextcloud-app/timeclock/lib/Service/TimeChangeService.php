<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use DateTimeImmutable;
use OCA\TimeClock\Db\Repo;

/**
 * Time-change requests: an employee asks for a missed punch to be added or an existing punch to be corrected
 * (from the PIN station or the web). A manager approves or denies; approval creates/updates the punch, which is
 * marked as edited and audited. Nothing changes on the timesheet until a manager approves.
 */
class TimeChangeService {
	public function __construct(
		private Repo $repo,
		private PayCalc $calc,
		private ClockService $clock,
	) {
	}

	private function ts(string $date, string $time): int {
		$d = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $date . ' ' . $time, $this->calc->tz());
		if (!$d || $d->format('Y-m-d H:i') !== $date . ' ' . $time) {
			throw new UserError('Enter a valid date and times (HH:MM).');
		}
		return $d->getTimestamp();
	}

	/** Validates times against locks and overlaps; returns [in, out]. */
	private function check(array $emp, int $in, int $out, ?int $ignorePunch): void {
		if ($out <= $in) {
			throw new UserError('The end time must be after the start time.');
		}
		if ($out - $in > 24 * 3600) {
			throw new UserError('A single punch cannot be longer than 24 hours.');
		}
		if ($in > time() + 300 || $out > time() + 300) {
			throw new UserError('Times in the future cannot be requested.');
		}
		if ($this->calc->isLocked($in)) {
			throw new UserError('That pay period is closed. Please ask a manager.', 403);
		}
		foreach ($this->repo->all('punches', [['employee_id', '=', (int)$emp['id']]]) as $p) {
			if ($p['id'] === $ignorePunch) {
				continue;
			}
			if ($in < ($p['clock_out'] ?? PHP_INT_MAX) && $out > $p['clock_in']) {
				throw new UserError('This overlaps another punch (' . $this->calc->fmt($p['clock_in']) . ').');
			}
		}
	}

	/**
	 * @param string $date  day the shift started (Y-m-d)
	 * @param string $start HH:MM
	 * @param string $end   HH:MM (earlier than start = next day)
	 */
	public function request(array $emp, int $punchId, string $date, string $start, string $end, string $reason, string $actor): array {
		$reason = trim($reason);
		if ($reason === '') {
			throw new UserError('Please explain why the time needs to change.');
		}
		$orig = null;
		if ($punchId > 0) {
			$orig = $this->repo->one('punches', $punchId);
			if (!$orig || $orig['employee_id'] !== $emp['id'] || $orig['source'] === 'timeoff') {
				throw new UserError('That punch cannot be corrected.', 400);
			}
			if ($this->calc->isLocked($orig['clock_in'])) {
				throw new UserError('That pay period is closed. Please ask a manager.', 403);
			}
		}
		$in = $this->ts($date, $start);
		$out = $this->ts($date, $end);
		if ($out <= $in) {
			$out += 86400; // overnight shift
		}
		$this->check($emp, $in, $out, $orig ? $orig['id'] : null);
		$id = $this->repo->insert('timechange', [
			'employee_id' => $emp['id'], 'punch_id' => $orig ? $orig['id'] : 0, 'clock_in' => $in, 'clock_out' => $out,
			'orig_in' => $orig ? $orig['clock_in'] : 0, 'orig_out' => $orig ? (int)($orig['clock_out'] ?? 0) : 0,
			'reason' => mb_substr($reason, 0, 250), 'status' => 'pending', 'decided_by' => '', 'decided_at' => 0, 'created' => time(),
		]);
		$this->clock->audit($actor, 'timechange_request', $emp['id'], "#$id " . ($orig ? "punch #{$orig['id']} → " : 'add ') . $this->calc->fmt($in) . ' – ' . $this->calc->fmt($out) . ": $reason");
		return $this->repo->one('timechange', $id);
	}

	public function decide(int $id, bool $approve, string $actor): array {
		$r = $this->repo->one('timechange', $id);
		if (!$r || $r['status'] !== 'pending') {
			throw new UserError('Request not found or already decided.', 404);
		}
		$emp = $this->repo->one('employees', $r['employee_id']);
		if ($approve) {
			$orig = $r['punch_id'] ? $this->repo->one('punches', $r['punch_id']) : null;
			if ($r['punch_id'] && !$orig) {
				throw new UserError('The punch no longer exists. Deny this request.');
			}
			$this->check($emp, $r['clock_in'], $r['clock_out'], $orig ? $orig['id'] : null);
			$why = 'Employee request: ' . $r['reason'];
			if ($orig) {
				$this->repo->update('punches', $orig['id'], ['clock_in' => $r['clock_in'], 'clock_out' => $r['clock_out'], 'edited' => 1, 'edit_reason' => $why]);
			} else {
				$this->repo->insert('punches', [
					'employee_id' => $r['employee_id'], 'job_id' => (int)$emp['job_id'], 'clock_in' => $r['clock_in'], 'clock_out' => $r['clock_out'],
					'note' => 'Time change request', 'source' => 'correction', 'created_by' => $actor, 'edited' => 1, 'edit_reason' => $why,
				]);
			}
		}
		$this->repo->update('timechange', $id, ['status' => $approve ? 'approved' : 'denied', 'decided_by' => $actor, 'decided_at' => time()]);
		$this->clock->audit($actor, $approve ? 'timechange_approve' : 'timechange_deny', $r['employee_id'], "#$id");
		return $this->repo->one('timechange', $id);
	}

	public function cancel(int $id, string $actor): void {
		$r = $this->repo->one('timechange', $id);
		if ($r) {
			$this->repo->delete('timechange', $id);
			$this->clock->audit($actor, 'timechange_cancel', $r['employee_id'], "#$id {$r['status']}");
		}
	}

	public function describe(array $rows): array {
		return $this->clock->describeTimechanges($rows);
	}
}
