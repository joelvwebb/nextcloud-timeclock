<?php
declare(strict_types=1);

namespace OCA\TimeClock\Controller;

use OCA\TimeClock\Db\Repo;
use OCA\TimeClock\Service\Access;
use OCA\TimeClock\Service\ReportService;
use OCA\TimeClock\Service\SettingsService;
use OCA\TimeClock\Service\UserError;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;

class ReportController extends BaseController {
	public function __construct(
		string $appName,
		IRequest $request,
		?string $userId,
		Access $access,
		Repo $repo,
		SettingsService $settings,
		private ReportService $reports,
	) {
		parent::__construct($appName, $request, $userId, $access, $repo, $settings);
	}

	#[NoAdminRequired]
	public function run(string $type, string $from = '', string $to = '', int $employee_id = 0, int $department_id = 0, bool $inactive = false): DataResponse {
		return $this->guard(function () use ($type, $from, $to, $employee_id, $department_id, $inactive) {
			$p = ['employee_id' => $employee_id, 'department_id' => $department_id, 'inactive' => $inactive];
			if ($from !== '') {
				$p['from'] = $from;
			}
			if ($to !== '') {
				$p['to'] = $to;
			}
			if (!$this->access->isReporter($this->userId)) {
				if (!$this->settings->get()['employee_view_own'] || !in_array($type, ['summary', 'daily', 'punchcard', 'tips', 'leave', 'timecard', 'ledger', 'holiday'], true)) {
					throw new UserError('Not allowed.', 403);
				}
				$p['employee_id'] = $this->target(0)['id'];
				$p['department_id'] = 0;
			}
			return $this->reports->run($type, $p);
		});
	}
}
