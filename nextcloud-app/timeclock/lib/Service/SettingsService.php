<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use OCP\IConfig;

class SettingsService {
	public const DEFAULTS = [
		// general
		'timezone' => '',
		'week_start' => 1,
		'auto_enroll' => false,
		'employee_group' => '',
		'admin_users' => '',
		'report_users' => '',
		'report_group' => '',
		'admin_group' => '',
		'manager_group' => '',
		'employee_view_own' => true,
		'idle_logout_minutes' => 0,
		'hide_inactive' => true,
		// punching
		'require_note' => false,
		'capture_photo' => false,
		'require_photo' => false,
		'capture_geo' => false,
		'early_punch_minutes' => 0,
		'tardy_grace' => 5,
		'missed_punch_hours' => 16,
		// overtime & pay
		'daily_ot1' => 8.0,
		'daily_ot2' => 12.0,
		'weekly_ot' => 40.0,
		'seventh_day_ot' => false,
		'ot_mult' => 1.5,
		'dt_mult' => 2.0,
		'rounding_minutes' => 0,
		'rounding_mode' => 'nearest',
		'break_auto' => false,
		'break_after_hours' => 6.0,
		'break_minutes' => 30,
		// pay periods & locking
		'pay_period' => 'weekly',
		'pay_anchor' => '',
		'lock_through' => '',
		// holiday / minimum pay / leave math
		'holiday_mult' => 1.0,
		'holiday_min_days' => 0,
		'min_paid_hours' => 0.0,
		'hours_per_day' => 8.0,
		'leave_year_start' => '01-01',
		// time off
		'leave_days' => '1,2,3,4,5',
		'leave_start_time' => '09:00',
		// alerts
		'alert_email' => '',
		'alert_on_punch' => false,
		'alert_on_timeoff' => true,
		'alert_weekly_hours' => 0.0,
		// QuickBooks export: payroll item names must match QuickBooks exactly
		'qb_name_format' => 'as_is',
		'qb_item_reg' => 'Hourly Rate',
		'qb_item_ot' => 'Overtime Rate',
		'qb_item_dt' => 'Double-time Rate',
		'qb_item_holiday' => 'Holiday Hourly Rate',
		'qb_item_vac' => 'Vacation Hourly Rate',
		'qb_item_sick' => 'Sick Hourly Rate',
		'qb_item_pers' => 'Personal Hourly Rate',
		'qb_item_oth' => 'Other Leave Hourly Rate',
		// public station
		'kiosk_enabled' => false,
		'kiosk_token' => '',
		'kiosk_title' => 'Time Clock',
		'kiosk_allow_timechange' => true,
		'kiosk_allow_timeoff' => true,
		'kiosk_allow_tips' => true,
		'kiosk_show_hours' => true,
	];

	public const ADMIN_ONLY = ['kiosk_token', 'alert_email', 'admin_group', 'manager_group', 'employee_group', 'admin_users', 'report_users', 'report_group'];

	private ?array $cache = null;

	public function __construct(private IConfig $config) {
	}

	public function get(): array {
		if ($this->cache === null) {
			$j = json_decode($this->config->getAppValue('timeclock', 'settings', '{}'), true);
			$this->cache = array_merge(self::DEFAULTS, is_array($j) ? $j : []);
		}
		return $this->cache;
	}

	public function forClient(bool $admin): array {
		$s = $this->get();
		if (!$admin) {
			foreach (self::ADMIN_ONLY as $k) {
				unset($s[$k]);
			}
		}
		return $s;
	}

	public function save(array $in): array {
		$cur = $this->get();
		foreach (self::DEFAULTS as $k => $def) {
			if ($k === 'kiosk_token' || !array_key_exists($k, $in)) {
				continue;
			}
			$v = $in[$k];
			if (is_bool($def)) {
				$v = filter_var($v, FILTER_VALIDATE_BOOLEAN);
			} elseif (is_int($def)) {
				$v = (int)$v;
			} elseif (is_float($def)) {
				$v = (float)$v;
			} else {
				$v = trim((string)$v);
			}
			$cur[$k] = $v;
		}
		if (!empty($in['regen_kiosk']) || ($cur['kiosk_enabled'] && $cur['kiosk_token'] === '')) {
			$cur['kiosk_token'] = bin2hex(random_bytes(12));
		}
		$this->config->setAppValue('timeclock', 'settings', json_encode($cur));
		$this->cache = $cur;
		return $cur;
	}
}
