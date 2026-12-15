<?php
declare(strict_types=1);

namespace OCA\TimeClock\Db;

use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\IDBConnection;

/**
 * Tiny generic data layer. Column types: i=int, s=string, f=float.
 */
class Repo {
	public const SCHEMA = [
		'employees' => [
			'uid' => 's', 'name' => 's', 'email' => 's', 'pin' => 's', 'badge' => 's',
			'department_id' => 'i', 'shift_id' => 'i', 'job_id' => 'i',
			'hourly_rate' => 'f', 'salaried' => 'i', 'weekly_salary' => 'f', 'ot_exempt' => 'i', 'volunteer' => 'i',
			'active' => 'i', 'hire_date' => 's',
			'no_holiday' => 'i',
		],
		'leave_rules' => ['employee_id' => 'i', 'type' => 's', 'method' => 's', 'rate' => 'f', 'annual' => 'f', 'cap' => 'f', 'carry' => 'f', 'wait_days' => 'i'],
		'adjustments' => ['employee_id' => 'i', 'type' => 's', 'date' => 's', 'hours' => 'f', 'note' => 's'],
		'departments' => ['name' => 's'],
		'jobs' => ['code' => 's', 'name' => 's', 'active' => 'i'],
		'shifts' => ['name' => 's', 'start_time' => 's', 'end_time' => 's', 'pay_diff' => 'f'],
		'holidays' => ['date' => 's', 'name' => 's', 'hours' => 'f', 'affects_ot' => 'i'],
		'punches' => [
			'employee_id' => 'i', 'job_id' => 'i', 'clock_in' => 'i', 'clock_out' => 'i',
			'note' => 's', 'out_note' => 's', 'photo' => 's', 'lat' => 'f', 'lng' => 'f',
			'source' => 's', 'force_ot' => 'i', 'timeoff_id' => 'i', 'created_by' => 's',
			'edited' => 'i', 'edit_reason' => 's',
		],
		'timeoff' => [
			'employee_id' => 'i', 'type' => 's', 'start_date' => 's', 'end_date' => 's',
			'hours_per_day' => 'f', 'hours_total' => 'f', 'status' => 's', 'note' => 's',
			'decided_by' => 's', 'decided_at' => 'i', 'created' => 'i',
		],
		'timechange' => [
			'employee_id' => 'i', 'punch_id' => 'i', 'clock_in' => 'i', 'clock_out' => 'i', 'orig_in' => 'i', 'orig_out' => 'i',
			'reason' => 's', 'status' => 's', 'decided_by' => 's', 'decided_at' => 'i', 'created' => 'i',
		],
		'tips' => [
			'employee_id' => 'i', 'date' => 's', 'cash' => 'f', 'card' => 'f',
			'paid_out' => 'f', 'note' => 's',
		],
		'audit' => ['ts' => 'i', 'actor' => 's', 'action' => 's', 'employee_id' => 'i', 'detail' => 's'],
		'messages' => ['employee_id' => 'i', 'text' => 's', 'active' => 'i'],
	];

	/** Columns stored as TEXT instead of VARCHAR(255). */
	public const TEXT_COLS = ['photo', 'detail', 'text'];

	public function __construct(private IDBConnection $db) {
	}

	/** Returns a placeholder string on Nextcloud <= 34 and an IParameter object on 35+; both work in expressions. */
	private function param(IQueryBuilder $qb, mixed $v): mixed {
		if ($v === null) {
			return $qb->createNamedParameter(null, IQueryBuilder::PARAM_NULL);
		}
		return $qb->createNamedParameter($v, is_int($v) ? IQueryBuilder::PARAM_INT : IQueryBuilder::PARAM_STR);
	}

	/** Every table also carries `cid`, a client-generated id used for idempotent sync. */
	private function cols(string $t): array {
		return self::SCHEMA[$t] + ['cid' => 's'];
	}

	private function cast(string $t, array $r): array {
		$r['id'] = (int)$r['id'];
		foreach ($this->cols($t) as $c => $ty) {
			if (!array_key_exists($c, $r) || $r[$c] === null) {
				continue;
			}
			if ($ty === 'i') {
				$r[$c] = (int)$r[$c];
			} elseif ($ty === 'f') {
				$r[$c] = (float)$r[$c];
			}
		}
		return $r;
	}

	public function clean(string $t, array $d): array {
		$o = [];
		foreach ($this->cols($t) as $c => $ty) {
			if (!array_key_exists($c, $d)) {
				continue;
			}
			$v = $d[$c];
			if ($v !== null) {
				$v = match ($ty) {
					'i' => (int)$v,
					'f' => (float)$v,
					default => (string)$v,
				};
			}
			$o[$c] = $v;
		}
		return $o;
	}

	public function known(string $t): bool {
		return isset(self::SCHEMA[$t]);
	}

	/** @param array<int,array{0:string,1:string,2:mixed}> $where */
	public function all(string $t, array $where = [], string $order = 'id', bool $desc = false, ?int $limit = null): array {
		$qb = $this->db->getQueryBuilder();
		$qb->select('*')->from('tc_' . $t);
		foreach ($where as [$c, $op, $v]) {
			$x = $qb->expr();
			$qb->andWhere(match ($op) {
				'=' => $v === null ? $x->isNull($c) : $x->eq($c, $this->param($qb, $v)),
				'!=' => $v === null ? $x->isNotNull($c) : $x->neq($c, $this->param($qb, $v)),
				'<' => $x->lt($c, $this->param($qb, $v)),
				'<=' => $x->lte($c, $this->param($qb, $v)),
				'>' => $x->gt($c, $this->param($qb, $v)),
				'>=' => $x->gte($c, $this->param($qb, $v)),
			});
		}
		$qb->orderBy($order, $desc ? 'DESC' : 'ASC');
		if ($order !== 'id') {
			$qb->addOrderBy('id', 'ASC');
		}
		if ($limit !== null) {
			$qb->setMaxResults($limit);
		}
		$res = $qb->executeQuery();
		$rows = $res->fetchAll();
		$res->closeCursor();
		return array_map(fn ($r) => $this->cast($t, $r), $rows);
	}

	public function one(string $t, int $id): ?array {
		$r = $this->all($t, [['id', '=', $id]], 'id', false, 1);
		return $r[0] ?? null;
	}

	public function firstWhere(string $t, array $where): ?array {
		return $this->all($t, $where, 'id', false, 1)[0] ?? null;
	}

	public function insert(string $t, array $d): int {
		$d = $this->clean($t, $d);
		$qb = $this->db->getQueryBuilder();
		$vals = [];
		foreach ($d as $c => $v) {
			$vals[$c] = $this->param($qb, $v);
		}
		$qb->insert('tc_' . $t)->values($vals)->executeStatement();
		return (int)$this->db->lastInsertId('*PREFIX*tc_' . $t);
	}

	public function update(string $t, int $id, array $d): void {
		$d = $this->clean($t, $d);
		if (!$d) {
			return;
		}
		$qb = $this->db->getQueryBuilder();
		$qb->update('tc_' . $t);
		foreach ($d as $c => $v) {
			$qb->set($c, $this->param($qb, $v));
		}
		$qb->where($qb->expr()->eq('id', $qb->createNamedParameter($id, IQueryBuilder::PARAM_INT)))->executeStatement();
	}

	public function delete(string $t, int $id): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete('tc_' . $t)->where($qb->expr()->eq('id', $qb->createNamedParameter($id, IQueryBuilder::PARAM_INT)))->executeStatement();
	}

	public function deleteAll(string $t): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete('tc_' . $t)->executeStatement();
	}

	public function deleteWhere(string $t, string $col, int $val): void {
		$qb = $this->db->getQueryBuilder();
		$qb->delete('tc_' . $t)->where($qb->expr()->eq($col, $qb->createNamedParameter($val, IQueryBuilder::PARAM_INT)))->executeStatement();
	}

	public function openPunch(int $empId): ?array {
		return $this->firstWhere('punches', [['employee_id', '=', $empId], ['clock_out', '=', null]]);
	}
}
