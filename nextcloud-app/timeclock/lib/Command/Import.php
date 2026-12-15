<?php
declare(strict_types=1);

namespace OCA\TimeClock\Command;

use OCA\TimeClock\Db\Repo;
use OCA\TimeClock\Service\DataService;
use OCA\TimeClock\Service\UserError;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputArgument;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Input\InputOption;
use Symfony\Component\Console\Output\OutputInterface;

/** occ timeclock:import FILE [--mode=merge|replace] – import a Time Clock backup (JSON) from the server's filesystem. */
class Import extends Command {
	public function __construct(private DataService $data, private Repo $repo) {
		parent::__construct();
	}

	protected function configure(): void {
		$this->setName('timeclock:import')
			->setDescription('Import a Time Clock backup / conversion file (JSON). Safe to repeat: existing rows are skipped.')
			->addArgument('file', InputArgument::REQUIRED, 'Path to the JSON file')
			->addOption('mode', null, InputOption::VALUE_REQUIRED, 'merge (default) adds what is missing; replace WIPES all Time Clock data first', 'merge')
			->addOption('dry-run', null, InputOption::VALUE_NONE, 'Show what would be added, without changing anything');
	}

	protected function execute(InputInterface $input, OutputInterface $output): int {
		$file = (string)$input->getArgument('file');
		$mode = (string)$input->getOption('mode');
		if (!in_array($mode, ['merge', 'replace'], true)) {
			$output->writeln('<error>--mode must be merge or replace</error>');
			return 1;
		}
		if (!is_readable($file)) {
			$output->writeln("<error>Cannot read $file</error>");
			return 1;
		}
		$data = json_decode((string)file_get_contents($file), true);
		if (!is_array($data)) {
			$output->writeln('<error>Not valid JSON</error>');
			return 1;
		}
		$counts = array_map('count', $data['tables'] ?? []);
		$output->writeln('File holds: ' . json_encode(array_filter($counts)));
		$dry = (bool)$input->getOption('dry-run');
		try {
			$rep = $this->data->import($data, $mode, $dry);
		} catch (UserError $e) {
			$output->writeln('<error>' . $e->getMessage() . '</error>');
			return 1;
		}
		if ($dry) {
			$output->writeln('DRY RUN - nothing was changed. Would add:');
		} else {
			$this->repo->insert('audit', ['ts' => time(), 'actor' => 'occ', 'action' => 'data_import', 'employee_id' => 0, 'detail' => "occ timeclock:import $mode " . basename($file)]);
		}
		foreach ($rep as $t => $r) {
			if ($r['added'] || $r['skipped']) {
				$output->writeln(sprintf('  %-12s %s %6d   already present %6d', $t, $dry ? 'would add' : 'added', $r['added'], $r['skipped']));
			}
		}
		foreach ($rep['employees']['names'] ?? [] as $n) {
			$output->writeln('    employee ' . ($dry ? 'to add' : 'added') . ': ' . $n);
		}
		$output->writeln('<info>Done.</info>');
		return 0;
	}
}
