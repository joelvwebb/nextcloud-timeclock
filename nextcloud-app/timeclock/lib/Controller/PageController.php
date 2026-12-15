<?php
declare(strict_types=1);

namespace OCA\TimeClock\Controller;

use OCA\TimeClock\Service\Access;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\IRequest;

class PageController extends Controller {
	public function __construct(string $appName, IRequest $request, private Access $access, private ?string $userId) {
		parent::__construct($appName, $request);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function index(): TemplateResponse {
		if (!$this->access->hasAccess($this->userId)) {
			$r = new TemplateResponse($this->appName, 'blocked');
			$r->setStatus(403);
			return $r;
		}
		return new TemplateResponse($this->appName, 'main');
	}
}
