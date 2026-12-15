<?php
declare(strict_types=1);

namespace OCA\TimeClock\Service;

class UserError extends \Exception {
	public function __construct(string $message, int $code = 400) {
		parent::__construct($message, $code);
	}
}
