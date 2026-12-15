<?php
declare(strict_types=1);

$id = ['id' => '\d+'];
return ['routes' => [
	['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],

	// Public PIN station
	['name' => 'kiosk#page', 'url' => '/station/{token}', 'verb' => 'GET'],
	['name' => 'kiosk#config', 'url' => '/station/{token}/config', 'verb' => 'GET'],
	['name' => 'kiosk#login', 'url' => '/station/{token}/login', 'verb' => 'POST'],
	['name' => 'kiosk#punch', 'url' => '/station/{token}/punch', 'verb' => 'POST'],
	['name' => 'kiosk#timeoff', 'url' => '/station/{token}/timeoff', 'verb' => 'POST'],
	['name' => 'kiosk#cancelTimeoff', 'url' => '/station/{token}/timeoff/cancel', 'verb' => 'POST'],
	['name' => 'kiosk#timechange', 'url' => '/station/{token}/timechange', 'verb' => 'POST'],
	['name' => 'kiosk#cancelTimechange', 'url' => '/station/{token}/timechange/cancel', 'verb' => 'POST'],
	['name' => 'kiosk#tip', 'url' => '/station/{token}/tip', 'verb' => 'POST'],
	['name' => 'kiosk#hours', 'url' => '/station/{token}/hours', 'verb' => 'POST'],

	// Authenticated API
	['name' => 'api#me', 'url' => '/api/me', 'verb' => 'GET'],
	['name' => 'api#clockIn', 'url' => '/api/punch/in', 'verb' => 'POST'],
	['name' => 'api#clockOut', 'url' => '/api/punch/out', 'verb' => 'POST'],
	['name' => 'api#switchJob', 'url' => '/api/punch/switch', 'verb' => 'POST'],
	['name' => 'api#forceOut', 'url' => '/api/punch/forceout', 'verb' => 'POST'],
	['name' => 'api#whosin', 'url' => '/api/whosin', 'verb' => 'GET'],
	['name' => 'api#punches', 'url' => '/api/punches', 'verb' => 'GET'],
	['name' => 'api#statements', 'url' => '/api/statements', 'verb' => 'GET'],
	['name' => 'api#createPunch', 'url' => '/api/punches', 'verb' => 'POST'],
	['name' => 'api#photo', 'url' => '/api/punches/{id}/photo', 'verb' => 'GET', 'requirements' => $id],
	['name' => 'api#updatePunch', 'url' => '/api/punches/{id}', 'verb' => 'PUT', 'requirements' => $id],
	['name' => 'api#deletePunch', 'url' => '/api/punches/{id}', 'verb' => 'DELETE', 'requirements' => $id],
	['name' => 'api#timeoff', 'url' => '/api/timeoff', 'verb' => 'GET'],
	['name' => 'api#requestTimeoff', 'url' => '/api/timeoff', 'verb' => 'POST'],
	['name' => 'api#decideTimeoff', 'url' => '/api/timeoff/{id}/decide', 'verb' => 'POST', 'requirements' => $id],
	['name' => 'api#timechanges', 'url' => '/api/timechange', 'verb' => 'GET'],
	['name' => 'api#decideTimechange', 'url' => '/api/timechange/{id}/decide', 'verb' => 'POST', 'requirements' => $id],
	['name' => 'api#cancelTimechange', 'url' => '/api/timechange/{id}', 'verb' => 'DELETE', 'requirements' => $id],
	['name' => 'api#cancelTimeoff', 'url' => '/api/timeoff/{id}', 'verb' => 'DELETE', 'requirements' => $id],
	['name' => 'api#tips', 'url' => '/api/tips', 'verb' => 'GET'],
	['name' => 'api#addTip', 'url' => '/api/tips', 'verb' => 'POST'],
	['name' => 'api#deleteTip', 'url' => '/api/tips/{id}', 'verb' => 'DELETE', 'requirements' => $id],
	['name' => 'report#run', 'url' => '/api/report/{type}', 'verb' => 'GET'],

	// Desktop sync (Basic auth with an app password)
	['name' => 'sync#ping', 'url' => '/api/ping', 'verb' => 'GET'],
	['name' => 'sync#pull', 'url' => '/api/sync/pull', 'verb' => 'GET'],
	['name' => 'sync#push', 'url' => '/api/sync/push', 'verb' => 'POST'],

	// Data import / export
	['name' => 'admin#export', 'url' => '/api/export', 'verb' => 'GET'],
	['name' => 'admin#import', 'url' => '/api/import', 'verb' => 'POST'],
	['name' => 'admin#importRows', 'url' => '/api/import/rows', 'verb' => 'POST'],

	// Admin
	['name' => 'admin#list', 'url' => '/api/entity/{entity}', 'verb' => 'GET'],
	['name' => 'admin#create', 'url' => '/api/entity/{entity}', 'verb' => 'POST'],
	['name' => 'admin#update', 'url' => '/api/entity/{entity}/{id}', 'verb' => 'PUT', 'requirements' => $id],
	['name' => 'admin#delete', 'url' => '/api/entity/{entity}/{id}', 'verb' => 'DELETE', 'requirements' => $id],
	['name' => 'admin#leaveRules', 'url' => '/api/employees/{id}/leave', 'verb' => 'GET'],
	['name' => 'admin#saveLeaveRules', 'url' => '/api/employees/{id}/leave', 'verb' => 'PUT'],
	['name' => 'admin#ncUsers', 'url' => '/api/ncusers', 'verb' => 'GET'],
	['name' => 'admin#ncGroups', 'url' => '/api/ncgroups', 'verb' => 'GET'],
	['name' => 'admin#importUsers', 'url' => '/api/employees/import', 'verb' => 'POST'],
	['name' => 'admin#getSettings', 'url' => '/api/settings', 'verb' => 'GET'],
	['name' => 'admin#saveSettings', 'url' => '/api/settings', 'verb' => 'POST'],
]];
