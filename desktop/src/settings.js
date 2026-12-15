'use strict';
/* Same defaults as the Nextcloud app's SettingsService (a test keeps them in sync). */
const DEFAULTS = {
	timezone: '', week_start: 1, auto_enroll: false, employee_group: '', admin_users: '', report_users: '', report_group: '', admin_group: '', manager_group: '', employee_view_own: true, idle_logout_minutes: 0, hide_inactive: true,
	qb_name_format: 'as_is', qb_item_reg: 'Hourly Rate', qb_item_ot: 'Overtime Rate', qb_item_dt: 'Double-time Rate', qb_item_holiday: 'Holiday Hourly Rate', qb_item_vac: 'Vacation Hourly Rate', qb_item_sick: 'Sick Hourly Rate', qb_item_pers: 'Personal Hourly Rate', qb_item_oth: 'Other Leave Hourly Rate',
	require_note: false, capture_photo: false, require_photo: false, capture_geo: false, early_punch_minutes: 0, tardy_grace: 5, missed_punch_hours: 16,
	daily_ot1: 8.0, daily_ot2: 12.0, weekly_ot: 40.0, seventh_day_ot: false, ot_mult: 1.5, dt_mult: 2.0,
	rounding_minutes: 0, rounding_mode: 'nearest', break_auto: false, break_after_hours: 6.0, break_minutes: 30,
	pay_period: 'weekly', pay_anchor: '', lock_through: '',
	holiday_mult: 1.0, holiday_min_days: 0, min_paid_hours: 0.0, hours_per_day: 8.0, leave_year_start: '01-01',
	leave_days: '1,2,3,4,5', leave_start_time: '09:00',
	alert_email: '', alert_on_punch: false, alert_on_timeoff: true, alert_weekly_hours: 0.0,
	kiosk_enabled: false, kiosk_token: '', kiosk_title: 'Time Clock', kiosk_allow_timechange: true,
	kiosk_allow_timeoff: true, kiosk_allow_tips: true, kiosk_show_hours: true,
};
// PHP distinguishes int and float defaults; JS cannot, so list the integer ones.
const INT_KEYS = new Set(['week_start', 'idle_logout_minutes', 'early_punch_minutes', 'tardy_grace', 'break_minutes', 'rounding_minutes', 'holiday_min_days']);

function normalize(inp, cur) {
	const out = Object.assign({}, cur);
	for (const [k, def] of Object.entries(DEFAULTS)) {
		if (k === 'kiosk_token' || !(k in inp)) continue;
		let v = inp[k];
		if (typeof def === 'boolean') v = v === true || v === 'true' || v === 1 || v === '1' || v === 'on';
		else if (typeof def === 'number') v = INT_KEYS.has(k) ? (parseInt(v, 10) || 0) : (parseFloat(v) || 0);
		else v = String(v ?? '').trim();
		out[k] = v;
	}
	return out;
}
module.exports = { DEFAULTS, normalize };
