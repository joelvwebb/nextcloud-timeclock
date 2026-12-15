<?php
// Runs tests/fixtures/scenarios.json against the PHP PayCalc / LeaveLedger without Nextcloud.
namespace OCP { interface IConfig { function getSystemValueString($k, $d = ''); function getAppValue($a, $k, $d = ''); function setAppValue($a, $k, $v); } interface IDBConnection {} }
namespace {
$root = dirname(__DIR__, 2);
$lib = (is_dir("$root/nextcloud-app/timeclock/lib") ? "$root/nextcloud-app/timeclock/lib" : "$root/lib") . '/';
foreach (['Db/Repo', 'Service/UserError', 'Service/SettingsService', 'Service/PayCalc', 'Service/LeaveLedger'] as $f) require $lib . $f . '.php';
use OCA\TimeClock\Db\Repo; use OCA\TimeClock\Service\{SettingsService, PayCalc, LeaveLedger};

class Cfg implements OCP\IConfig { public $json = '{}';
  function getSystemValueString($k, $d = '') { return 'UTC'; } function getAppValue($a, $k, $d = '') { return $this->json; } function setAppValue($a, $k, $v) {} }
class FRepo extends Repo { public $t = []; function __construct() {}
  function all(string $t, array $w = [], string $o = 'id', bool $d = false, ?int $l = null): array { return $this->t[$t] ?? []; }
  function one(string $t, int $id): ?array { foreach ($this->t[$t] ?? [] as $r) if ($r['id'] === $id) return $r; return null; } }

function ts($s) { return strtotime($s . ' UTC'); }
$fails = 0; $n = 0;
foreach (json_decode(file_get_contents("$root/tests/fixtures/scenarios.json"), true) as $sc) {
  $cfg = new Cfg; $cfg->json = json_encode($sc['settings']);
  $repo = new FRepo; $i = 1;
  $repo->t['punches'] = array_map(function ($p) use (&$i) { return ['id' => $i++, 'employee_id' => 1, 'job_id' => 0, 'clock_in' => ts($p['in']), 'clock_out' => ts($p['out']), 'source' => $p['source'] ?? 'web', 'force_ot' => $p['force_ot'] ?? 0, 'timeoff_id' => $p['timeoff_id'] ?? 0]; }, $sc['punches']);
  $repo->t['timeoff'] = array_map(fn($t) => ['id' => $t['id'], 'employee_id' => 1, 'type' => $t['type'], 'status' => 'approved', 'hours_total' => 8], $sc['timeoff'] ?? []);
  $repo->t['holidays'] = $sc['holidays'] ?? [];
  $repo->t['adjustments'] = array_map(fn($a) => $a + ['employee_id' => 1], $sc['adjustments'] ?? []);
  $s = new SettingsService($cfg); $calc = new PayCalc($repo, $s, $cfg);
  $emp = array_merge(['id' => 1, 'shift_id' => 0, 'hourly_rate' => 10, 'salaried' => 0, 'ot_exempt' => 0, 'weekly_salary' => 0, 'no_holiday' => 0, 'hire_date' => ''], array_diff_key($sc['employee'], ['rules' => 1]));
  $repo->t['leave_rules'] = []; foreach ($sc['employee']['rules'] ?? [] as $t => $r) $repo->t['leave_rules'][] = $r + ['id' => count($repo->t['leave_rules']) + 1, 'employee_id' => 1, 'type' => $t, 'rate' => 0, 'annual' => 0, 'cap' => 0, 'carry' => 0, 'wait_days' => 0];
  $got = [];
  if ($sc['kind'] === 'pay') { $got = $calc->compute($emp, $sc['range'][0], $sc['range'][1])['totals']; }
  else { $got = (new LeaveLedger($repo, $s, $calc))->compute($emp, $sc['asOf']); }
  $bad = [];
  $check = function ($exp, $act, $path) use (&$check, &$bad) {
    foreach ($exp as $k => $v) {
      if (is_array($v)) { if (isset($v[0]) || array_keys($v) === range(0, count($v) - 1)) { foreach ($v as $idx => $sub) $check($sub, $act[$k][$idx] ?? [], "$path.$k[$idx]"); } else $check($v, $act[$k] ?? [], "$path.$k"); }
      elseif (!isset($act[$k]) || abs($act[$k] - $v) > 0.011) $bad[] = "$path.$k expected $v got " . json_encode($act[$k] ?? null);
    } };
  $check($sc['expect'], $got, '');
  $n++; if ($bad) { $fails++; echo "FAIL {$sc['name']}: " . implode('; ', $bad) . "\n"; } else echo "ok   {$sc['name']}\n";
}
echo "\nPHP: " . ($n - $fails) . "/$n passed\n"; exit($fails ? 1 : 0);
}
