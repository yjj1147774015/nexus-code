import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProviderId } from '@nexuscode/contracts';
import { resolveNodeBinary } from '@nexuscode/platform';

export interface AgentMcpConfigInput {
  providerId: ProviderId;
  runtimeDir: string;
  mcpStdioScriptPath: string;
  mcpHttpUrl: string;
  authToken?: string;
  projectId: string;
  taskId: string;
  agentId: string;
  env?: Record<string, string | undefined>;
}

export interface AgentMcpInjection {
  cliArgs: string[];
  acpMcpServers: Array<{
    name: string;
    command: string;
    args: string[];
    env: Array<{ name: string; value: string }>;
  }>;
  configFilePath: string | null;
}

export async function buildAgentMcpInjection(
  input: AgentMcpConfigInput
): Promise<AgentMcpInjection> {
  const nodeInfo = resolveNodeBinary(input.env ?? process.env);
  const envList: Array<{ name: string; value: string }> = [
    { name: 'NEXUS_MCP_URL', value: input.mcpHttpUrl },
    { name: 'NEXUS_PROJECT_ID', value: input.projectId },
    { name: 'NEXUS_TASK_ID', value: input.taskId },
    { name: 'NEXUS_AGENT_ID', value: input.agentId }
  ];
  if (input.authToken) {
    envList.push({ name: 'NEXUS_AUTH_TOKEN', value: input.authToken });
  }
  for (const [k, v] of Object.entries(nodeInfo.extraEnv)) {
    envList.push({ name: k, value: v });
  }

  const envRecord = Object.fromEntries(envList.map((e) => [e.name, e.value]));
  const acpMcpServers = [
    {
      name: 'nexus-orchestrator',
      command: nodeInfo.command,
      args: [input.mcpStdioScriptPath],
      env: envList
    }
  ];

  await mkdir(input.runtimeDir, { recursive: true });

  if (input.providerId === 'claude' || input.providerId === 'codebuddy' || input.providerId === 'minimax') {
    const configPath = join(input.runtimeDir, `mcp-${input.taskId}.json`);
    await writeFile(
      configPath,
      JSON.stringify(
        {
          mcpServers: {
            'nexus-orchestrator': {
              command: nodeInfo.command,
              args: [input.mcpStdioScriptPath],
              env: envRecord
            }
          }
        },
        null,
        2
      ),
      'utf8'
    );
    return {
      cliArgs: ['--mcp-config', configPath],
      acpMcpServers,
      configFilePath: configPath
    };
  }

  if (input.providerId === 'codex') {
    const envToml = Object.entries(envRecord)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(', ');
    return {
      cliArgs: [
        '-c',
        `mcp_servers.nexus.command=${JSON.stringify(nodeInfo.command)}`,
        '-c',
        `mcp_servers.nexus.args=${JSON.stringify([input.mcpStdioScriptPath])}`,
        '-c',
        `mcp_servers.nexus.env={${envToml}}`
      ],
      acpMcpServers,
      configFilePath: null
    };
  }

  return {
    cliArgs: [],
    acpMcpServers,
    configFilePath: null
  };
}
