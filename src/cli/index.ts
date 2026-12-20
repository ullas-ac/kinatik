import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { buildKinatikServer } from '../server/app.js';
import { getDefaultDbPath, KinatikStore } from '../server/db.js';

function openBrowser(url: string): void {
  const cmd =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
        ? 'cmd'
        : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch {
    // Best-effort browser open; ignore in headless environments.
  }
}

const program = new Command();

program
  .name('kinatik')
  .description('Local-first agentic workflow studio and execution daemon')
  .version('0.1.0');

program
  .command('init')
  .description('Initialize local ~/.kinatik workspace database and default templates')
  .action(() => {
    const dbPath = getDefaultDbPath();
    const store = new KinatikStore(dbPath);
    const flows = store.listFlows();
    store.close();
    console.log(`Initialized Kinatik workspace at ${dbPath} (${flows.length} flows ready).`);
  });

program
  .command('start')
  .description('Start the local Kinatik daemon and web studio')
  .option('-p, --port <number>', 'Port to listen on', '4180')
  .option('--host <string>', 'Host interface to bind', '127.0.0.1')
  .option('--open', 'Open the web studio in your default browser', false)
  .action(async (opts: { port: string; host: string; open: boolean }) => {
    const port = Number(opts.port);
    const host = opts.host;
    const { app, scheduler } = await buildKinatikServer({ logger: false });
    await app.listen({ port, host });
    const url = `http://${host}:${port}`;
    console.log(`Kinatik studio running at ${url}`);
    console.log(`Active background schedules: ${scheduler.activeCount()}`);
    if (opts.open) {
      openBrowser(url);
    }

    const shutdown = async () => {
      await app.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });

program
  .command('status')
  .description('Check whether a local Kinatik daemon is running')
  .option('-p, --port <number>', 'Daemon port', '4180')
  .option('--host <string>', 'Daemon host', '127.0.0.1')
  .action(async (opts: { port: string; host: string }) => {
    const url = `http://${opts.host}:${opts.port}/api/health`;
    try {
      const res = await fetch(url);
      const data = (await res.json()) as { ok: boolean; activeSchedules: number; timestamp: string };
      console.log(`Online at ${url} (activeSchedules=${data.activeSchedules})`);
    } catch {
      console.error(`Kinatik daemon is not reachable at ${url}`);
      process.exitCode = 1;
    }
  });

program
  .command('export <flowId> [outFile]')
  .description('Export a flow to portable JSON')
  .action((flowId: string, outFile?: string) => {
    const store = new KinatikStore();
    const flow = store.getFlow(flowId);
    store.close();
    if (!flow) {
      console.error(`Flow '${flowId}' not found.`);
      process.exitCode = 1;
      return;
    }
    const payload = JSON.stringify(
      { format: 'kinatik/v1', flow: { ...flow, nodes: flow.nodes.map((node) => ({ ...node, apiKeyOverride: undefined })) } },
      null,
      2
    );
    if (outFile) {
      fs.writeFileSync(path.resolve(outFile), payload, 'utf8');
      console.log(`Exported '${flow.name}' to ${outFile}`);
    } else {
      console.log(payload);
    }
  });

program
  .command('import <file>')
  .description('Import a Kinatik JSON file into the local workspace')
  .action((file: string) => {
    const raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')) as { flow?: Record<string, unknown> } & Record<string, unknown>;
    const flowData = (raw.flow ?? raw) as Parameters<KinatikStore['saveFlow']>[0];
    const store = new KinatikStore();
    const saved = store.saveFlow({ ...flowData, id: `flow_${Date.now().toString(36)}`, status: 'draft' });
    store.close();
    console.log(`Imported '${saved.name}' as ${saved.id}`);
  });

program.parseAsync(process.argv);
