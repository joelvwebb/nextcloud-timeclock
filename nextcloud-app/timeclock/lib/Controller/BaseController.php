<?php
declare(strict_types=1);

namespace OCA\TimeClock\Controller;

use OCA\TimeClock\Db\Repo;
use OCA\TimeClock\Service\Access;
use OCA\TimeClock\Service\SettingsService;
use OCA\TimeClock\Service\UserError;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;

abstract class BaseController extends Controller {
	public function __construct(
		string $appName,
		IRequest $request,
		protected ?string $userId,
		protected Access $access,
		protected Repo $repo,
		protected SettingsService $settings,
	) {
		parent::__construct($appName, $request);
	}

	protected function guard(callable $f): DataResponse {
		try {
			// every backend call needs a role (administrator, manager or permitted employee)
			if (!$this->access->hasAccess($this->userId)) {
				throw new UserError('You do not have access to Time Clock. Use the kiosk to punch in and out.', 403);
			}
			return new DataResponse($f());
		} catch (UserError $e) {
			return new DataResponse(['error' => $e->getMessage()], $e->getCode() ?: 400);
		}
	}

	protected function needManager(): void {
		if (!$this->access->isManager($this->userId)) {
			throw new UserError('Managers only.', 403);
		}
	}

	protected function needAdmin(): void {
		if (!$this->access->isAdmin($this->userId)) {
			throw new UserError('Administrators only.', 403);
		}
	}

	protected function myEmp(): ?array {
		return $this->userId ? $this->access->employeeFor($this->userId) : null;
	}

	/** The employee an action applies to: self (id 0 / own id) or, for managers, anyone. */
	protected function target(int $employeeId): array {
		$me = $this->myEmp();
		if ($employeeId === 0 || ($me && $employeeId === $me['id'])) {
			if (!$me) {
				throw new UserError('No employee record for your account. Ask an administrator to add you.', 404);
			}
			return $me;
		}
		$this->needManager();
		$e = $this->repo->one('employees', $employeeId);
		if (!$e) {
			throw new UserError('Employee not found.', 404);
		}
		return $e;
	}
}
