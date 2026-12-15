<?php
declare(strict_types=1);

namespace OCA\TimeClock\Controller;

use OCA\TimeClock\Db\Repo;
use OCA\TimeClock\Service\Access;
use OCA\TimeClock\Service\SettingsService;
use OCA\TimeClock\Service\SyncService;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;

/**
 * API for the desktop app. Authenticate with a Nextcloud *app password*
 * (HTTP Basic) and send the header "OCS-APIRequest: true".
 */
class SyncController extends BaseController {
	public function __construct(
		string $appName,
		IRequest $request,
		?string $userId,
		Access $access,
		Repo $repo,
		SettingsService $settings,
		private SyncService $sync,
	) {
		parent::__construct($appName, $request, $userId, $access, $repo, $settings);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function ping(): DataResponse {
		return $this->guard(fn () => ['ok' => true, 'user' => $this->userId, 'role' => $this->access->role($this->userId), 'server_time' => time(), 'protocol' => 1]);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function pull(): DataResponse {
		return $this->guard(function () {
			$this->needAdmin();
			return $this->sync->pull();
		});
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function push(array $ops = []): DataResponse {
		return $this->guard(function () use ($ops) {
			$this->needAdmin();
			return $this->sync->push($ops, 'desktop:' . $this->userId);
		});
	}
}
