<?php
declare(strict_types=1);

namespace OCA\TimeClock\AppInfo;

use OCP\AppFramework\App;

class Application extends App {
	public const APP_ID = 'timeclock';

	public function __construct(array $urlParams = []) {
		parent::__construct(self::APP_ID, $urlParams);
	}
}
