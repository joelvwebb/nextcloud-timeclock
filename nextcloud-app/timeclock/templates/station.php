<?php
\OCP\Util::addScript('timeclock', 'pdf');
\OCP\Util::addScript('timeclock', 'station');
\OCP\Util::addStyle('timeclock', 'style');
?>
<div id="tc-station" class="tc tc-station" data-title="<?php p($_['title']); ?>"></div>
