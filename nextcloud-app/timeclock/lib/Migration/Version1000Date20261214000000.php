<?php
declare(strict_types=1);

namespace OCA\TimeClock\Migration;

use Closure;
use OCA\TimeClock\Db\Repo;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

class Version1000Date20261214000000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();

		foreach (Repo::SCHEMA as $name => $cols) {
			$tn = 'tc_' . $name;
			if ($schema->hasTable($tn)) {
				continue;
			}
			$t = $schema->createTable($tn);
			$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true, 'length' => 8]);
			foreach ($cols as $c => $ty) {
				if ($ty === 'i') {
					$opts = $c === 'clock_out' ? ['notnull' => false] : ['notnull' => false, 'default' => 0];
					$t->addColumn($c, Types::BIGINT, $opts);
				} elseif ($ty === 'f') {
					$t->addColumn($c, Types::FLOAT, ['notnull' => false, 'default' => 0]);
				} elseif (in_array($c, Repo::TEXT_COLS, true)) {
					$t->addColumn($c, Types::TEXT, ['notnull' => false]);
				} else {
					$t->addColumn($c, Types::STRING, ['notnull' => false, 'length' => 255]);
				}
			}
			$t->addColumn('cid', Types::STRING, ['notnull' => false, 'length' => 64]);
			$t->setPrimaryKey(['id']);
			if ($name === 'punches') {
				$t->addIndex(['employee_id', 'clock_in'], 'tc_punch_emp_in');
			}
			if ($name === 'employees') {
				$t->addIndex(['uid'], 'tc_emp_uid');
			}
			if ($name === 'audit') {
				$t->addIndex(['ts'], 'tc_audit_ts');
			}
		}
		return $schema;
	}
}
