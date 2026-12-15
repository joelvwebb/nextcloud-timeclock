<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use DateTimeImmutable;
use OCA\TimeClock\Db\Repo;
use OCP\IConfig;
use OCP\Mail\IMailer;
use OCP\Util;
use Psr\Log\LoggerInterface;

class ClockService {
	public function __construct(
		private Repo $repo,
		private SettingsService $settings,
		private PayCalc $calc,
		private LeaveLedger $ledger,
		private IMailer $mailer,
		private IConfig $config,
		private LoggerInterface $logger,
	) {
	}

	public function audit(string $actor, string $action, int $empId, string $detail = ''): void {
		$this->repo->insert('audit', ['ts' => time(), 'actor' => $actor, 'action' => $action, 'employee_id' => $empId, 'detail' => $detail]);
	}

	public function alert(string $subject, string $body): void {
		$to = $this->settings->get()['alert_email'];
		if ($to === '') {
			return;
		}
		try {
			$msg = $this->mailer->createMessage();
			$msg->setFrom([Util::getDefaultEmailAddress('timeclock') => 'Time Clock']);
			$msg->setTo(array_map('trim', explode(',', $to)));
			$msg->setSubject($subject);
			$msg->setPlainBody($body);
			$this->mailer->send($msg);
		} catch (\Throwable $e) {
			$this->logger->warning('Time Clock alert mail failed: ' . $e->getMessage(), ['app' => 'timeclock']);
		}
	}

	private function cleanPhoto(?string $p): string {
		if ($p && str_starts_with($p, 'data:image/jpeg;base64,') && strlen($p) < 200000 && preg_match('~^data:image/jpeg;base64,[A-Za-z0-9+/=]+$~', $p)) {
			return $p;
		}
		return '';
	}

	public function jobName(int $id): string {
		if (!$id) {
			return '';
		}
		$j = $this->repo->one('jobs', $id);
		return $j ? trim(($j['code'] ? $j['code'] . ' ' : '') . $j['name']) : '';
	}

	public function messagesFor(int $empId): array {
		$out = [];
		foreach ($this->repo->all('messages', [['active', '=', 1]]) as $m) {
			if ($m['employee_id'] === 0 || $m['employee_id'] === $empId) {
				$out[] = $m['text'];
			}
		}
		return $out;
	}

	public function clockIn(array $emp, array $o, string $actor, string $source): array {
		$s = $this->settings->get();
		if (!$emp['active']) {
			throw new UserError('This employee is not active.', 403);
		}
		if ($this->repo->openPunch($emp['id'])) {
			throw new UserError('Already clocked in.');
		}
		$now = time();
		if ($source !== 'manager' && (int)$s['early_punch_minutes'] > 0 && $emp['shift_id']) {
			$shift = $this->repo->one('shifts', (int)$emp['shift_id']);
			if ($shift && preg_match('/^\d{1,2}:\d{2}$/', (string)$shift['start_time'])) {
				$start = DateTimeImmutable::createFromFormat('!Y-m-d H:i', $this->calc->today() . ' ' . $shift['start_time'], $this->calc->tz());
				if ($start && $now < $start->getTimestamp() - (int)$s['early_punch_minutes'] * 60) {
					throw new UserError('Too early to clock in. Your shift starts at ' . $shift['start_time'] . '.');
				}
			}
		}
		$note = trim((string)($o['note'] ?? ''));
		if ($s['require_note'] && $note === '' && $source !== 'manager') {
			throw new UserError('A note is required when clocking in.');
		}
		$photo = $this->cleanPhoto($o['photo'] ?? '');
		if ($s['require_photo'] && $photo === '' && $source !== 'manager') {
			throw new UserError('A photo is required to clock in. Allow camera access and try again.');
		}
		$job = (int)($o['job_id'] ?? 0) ?: (int)$emp['job_id'];
		if ($job && !$this->repo->one('jobs', $job)) {
			$job = 0;
		}
		$id = $this->repo->insert('punches', [
			'employee_id' => $emp['id'], 'job_id' => $job, 'clock_in' => $now, 'note' => mb_substr($note, 0, 250),
			'photo' => $photo, 'lat' => (float)($o['lat'] ?? 0), 'lng' => (float)($o['lng'] ?? 0),
			'source' => $source, 'created_by' => $actor,
		]);
		$this->audit($actor, 'clock_in', $emp['id'], "via $source" . ($job ? ', job ' . $this->jobName($job) : ''));
		if ($s['alert_on_punch']) {
			$this->alert('Clock in: ' . $emp['name'], $emp['name'] . ' clocked in at ' . $this->calc->fmt($now) . ' via ' . $source);
		}
		return $this->repo->one('punches', $id);
	}

	public function clockOut(array $emp, array $o, string $actor, string $source): array {
		$p = $this->repo->openPunch($emp['id']);
		if (!$p) {
			throw new UserError('Not clocked in.');
		}
		$now = time();
		$this->repo->update('punches', $p['id'], [
			'clock_out' => $now, 'out_note' => mb_substr(trim((string)($o['note'] ?? '')), 0, 250),
		]);
		$this->audit($actor, 'clock_out', $emp['id'], "via $source");
		$s = $this->settings->get();
		if ($s['alert_on_punch']) {
			$this->alert('Clock out: ' . $emp['name'], $emp['name'] . ' clocked out at ' . $this->calc->fmt($now) . ' via ' . $source);
		}
		$this->checkWeeklyAlert($emp);
		return $this->repo->one('punches', $p['id']);
	}

	public function switchJob(array $emp, array $o, string $actor, string $source): array {
		if ($this->repo->openPunch($emp['id'])) {
			$this->clockOut($emp, ['note' => ''], $actor, $source);
		}
		return $this->clockIn($emp, $o, $actor, $source);
	}

	private function checkWeeklyAlert(array $emp): void {
		$lim = (float)$this->settings->get()['alert_weekly_hours'];
		if ($lim <= 0) {
			return;
		}
		$ws = $this->calc->weekStart($this->calc->today());
		$key = 'alerted_' . $emp['id'] . '_' . $ws;
		if ($this->config->getAppValue('timeclock', $key, '') !== '') {
			return;
		}
		$t = $this->calc->compute($emp, $ws, $this->calc->today())['totals'];
		if ($t['total'] > $lim) {
			$this->config->setAppValue('timeclock', $key, '1');
			$this->alert('Weekly hours exceeded: ' . $emp['name'], sprintf('%s has %.2f hours this week (limit %.2f).', $emp['name'], $t['total'], $lim));
		}
	}

	public function describeTimechanges(array $rows): array {
		return array_map(fn ($r) => $r + [
			'in' => $this->calc->fmt($r['clock_in']), 'out' => $this->calc->fmt($r['clock_out']),
			'was_in' => $r['orig_in'] ? $this->calc->fmt($r['orig_in']) : '', 'was_out' => $r['orig_out'] ? $this->calc->fmt($r['orig_out']) : '',
		], $rows);
	}

	/**
	 * One employee's hours for any period (PIN station "My hours"): totals, worked days and punches, newest first.
	 * @throws UserError
	 */
	public function hoursFor(array $emp, string $from, string $to): array {
		$ok = fn ($d) => preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) === 1;
		if (!$ok($from) || !$ok($to)) {
			throw new UserError('Choose a start and an end date.');
		}
		if ($from > $to) {
			[$from, $to] = [$to, $from];
		}
		$f = $this->calc->parseDate($from);
		$t = $this->calc->parseDate($to)->modify('+1 day');
		if ($f->diff($t)->days > 400) {
			throw new UserError('Choose a period of one year or less.');
		}
		$sum = $this->calc->compute($emp, $from, $to);
		$days = array_values(array_filter($sum['days'], fn ($d) => ($d['total'] ?? 0) > 0 || ($d['holiday_name'] ?? '') !== ''));
		usort($days, fn ($a, $b) => strcmp($b['date'], $a['date']));
		$punches = [];
		foreach ($this->repo->all('punches', [['employee_id', '=', $emp['id']], ['clock_in', '>=', $f->getTimestamp()], ['clock_in', '<', $t->getTimestamp()]], 'clock_in', true) as $p) {
			$punches[] = [
				'in' => $this->calc->fmt($p['clock_in']), 'out' => $this->calc->fmt($p['clock_out']),
				'hours' => $p['clock_out'] ? round(($p['clock_out'] - $p['clock_in']) / 3600, 2) : null,
				'job' => $this->jobName($p['job_id']), 'source' => $p['source'],
			];
		}
		return ['from' => $from, 'to' => $to, 'totals' => $sum['totals'], 'days' => $days, 'punches' => $punches];
	}

	/** Everything an employee screen needs (used by web app and the PIN station). */
	public function overview(array $emp): array {
		$s = $this->settings->get();
		$today = $this->calc->today();
		$open = $this->repo->openPunch($emp['id']);
		$week = $this->calc->compute($emp, $this->calc->weekStart($today), $today);
		$recent = [];
		foreach ($this->repo->all('punches', [['employee_id', '=', $emp['id']]], 'clock_in', true, 8) as $p) {
			$recent[] = [
				'in' => $this->calc->fmt($p['clock_in']), 'out' => $this->calc->fmt($p['clock_out']),
				'job' => $this->jobName($p['job_id']), 'source' => $p['source'], 'note' => $p['note'],
			];
		}
		$timeoff = $this->repo->all('timeoff', [['employee_id', '=', $emp['id']]], 'id', true, 15);
		$timechanges = $this->describeTimechanges($this->repo->all('timechange', [['employee_id', '=', $emp['id']]], 'id', true, 15));
		$punchList = [];
		foreach ($this->repo->all('punches', [['employee_id', '=', $emp['id']], ['source', '!=', 'timeoff']], 'clock_in', true, 15) as $p) {
			$punchList[] = ['id' => $p['id'], 'in' => $this->calc->fmt($p['clock_in']), 'out' => $this->calc->fmt($p['clock_out']), 'date' => $this->calc->fmt($p['clock_in'], 'Y-m-d'), 'start' => $this->calc->fmt($p['clock_in'], 'H:i'), 'end' => $p['clock_out'] ? $this->calc->fmt($p['clock_out'], 'H:i') : ''];
		}
		return [
			'employee' => ['id' => $emp['id'], 'name' => $emp['name'], 'job_id' => $emp['job_id']],
			'open' => $open ? ['id' => $open['id'], 'since' => $open['clock_in'], 'job' => $this->jobName($open['job_id']), 'job_id' => $open['job_id']] : null,
			'week' => $week['totals'],
			'balances' => $this->ledger->balances($emp),
			'messages' => $this->messagesFor($emp['id']),
			'jobs' => array_map(fn ($j) => ['id' => $j['id'], 'name' => trim(($j['code'] ? $j['code'] . ' ' : '') . $j['name'])], $this->repo->all('jobs', [['active', '=', 1]], 'name')),
			'recent' => $recent,
			'timeoff' => $timeoff,
			'timechanges' => $timechanges,
			'punches' => $punchList,
			'now' => time(),
			'today' => $today,
		];
	}
}
