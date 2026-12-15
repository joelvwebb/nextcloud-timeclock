<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

use OCA\TimeClock\Db\Repo;
use OCP\IGroupManager;
use OCP\IUserManager;

class Access {
	public function __construct(
		private IGroupManager $groups,
		private IUserManager $users,
		private SettingsService $settings,
		private Repo $repo,
	) {
	}

	public function role(?string $uid): string {
		if ($uid === null) {
			return 'none';
		}
		$s = $this->settings->get();
		if ($this->groups->isAdmin($uid) || ($s['admin_group'] !== '' && $this->groups->isInGroup($uid, $s['admin_group']))) {
			return 'admin';
		}
		if ($s['manager_group'] !== '' && $this->groups->isInGroup($uid, $s['manager_group'])) {
			return 'manager';
		}
		// Deny by default: ordinary Nextcloud users get NO access to the web app. They punch at the kiosk.
		// Only members of the optional employee group may use the web clock for their own time.
		if ($s['employee_group'] !== '' && $this->groups->isInGroup($uid, $s['employee_group'])) {
			return 'employee';
		}
		return 'none';
	}

	/** May this user open the web app at all? */
	public function hasAccess(?string $uid): bool {
		return $this->role($uid) !== 'none';
	}

	public function isAdmin(?string $uid): bool {
		return $this->role($uid) === 'admin';
	}

	public function isManager(?string $uid): bool {
		return in_array($this->role($uid), ['admin', 'manager'], true);
	}

	public function randomPin(): string {
		do {
			$pin = (string)random_int(1000, 9999);
		} while ($this->repo->firstWhere('employees', [['pin', '=', $pin]]) || $this->repo->firstWhere('employees', [['badge', '=', $pin]]));
		return $pin;
	}

	public function employeeFor(string $uid, bool $autoCreate = true): ?array {
		$e = $this->repo->firstWhere('employees', [['uid', '=', $uid]]);
		if ($e || !$autoCreate || !$this->settings->get()['auto_enroll']) {
			return $e;
		}
		$u = $this->users->get($uid);
		if (!$u) {
			return null;
		}
		$id = $this->repo->insert('employees', [
			'uid' => $uid, 'name' => $u->getDisplayName(), 'email' => (string)$u->getEMailAddress(),
			'pin' => $this->randomPin(), 'active' => 1, 'hire_date' => date('Y-m-d'),
		]);
		return $this->repo->one('employees', $id);
	}
}
