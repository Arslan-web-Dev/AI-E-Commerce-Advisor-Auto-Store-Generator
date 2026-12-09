import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { NextResponse } from 'next/server';

export interface AdminSyncSupabaseClient {
  auth: {
    getUser(): Promise<{ data: { user: { id: string } | null }; error: unknown }>;
  };
  from(table: string): {
    select(...args: unknown[]): {
      eq(...args: unknown[]): {
        maybeSingle(): PromiseLike<{ data: { role?: string | null } | null; error: unknown }>;
      };
    };
  };
}

export interface AdminSyncAdminClient {
  from(table: string): {
    select(...args: unknown[]): {
      limit(count: number): PromiseLike<{ data: unknown; error: unknown }>;
    } & PromiseLike<{ data: unknown; error: unknown }>;
    insert(payload: unknown): PromiseLike<{ data: unknown; error: unknown }>;
  };
}

export interface AdminSyncDeps {
  createClient?: () => Promise<AdminSyncSupabaseClient>;
  createAdminClient?: () => AdminSyncAdminClient;
  githubFetch?: (input: string, init?: RequestInit) => Promise<Response>;
  env?: Record<string, string | undefined>;
  now?: () => string;
}

const GITHUB_REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GITHUB_BRANCH_PATTERN = /^[A-Za-z0-9._/-]+$/;
const MAX_EXPORT_BYTES = 1_000_000;

interface AuditEntry {
  actor_id: string;
  repository: string;
  branch: string;
  commit_sha?: string;
  status: 'success' | 'failed';
  exported_keys: string[];
  error_message?: string;
}

async function recordAudit(
  adminClient: AdminSyncAdminClient,
  entry: AuditEntry,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await adminClient.from('config_sync_audit_log').insert(entry);
    if (error) return { ok: false, error: error instanceof Error ? error.message : String(error) };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Audit write failed' };
  }
}

function redactSecrets(message: string, secrets: Array<string | undefined>): string {
  let result = message;
  for (const secret of secrets) {
    if (secret) result = result.split(secret).join('[REDACTED]');
  }
  return result.slice(0, 500);
}

function safeResponseMessage(response: Response, secrets: Array<string | undefined>): Promise<string> {
  return response
    .json()
    .then((body) => redactSecrets(String(body?.message || body?.error || `GitHub API error (HTTP ${response.status})`), secrets))
    .catch(() => redactSecrets(`GitHub API error (HTTP ${response.status})`, secrets));
}

function validConfigRows(value: unknown): value is Array<{ config_key: string; description?: unknown; payload?: unknown; updated_at?: unknown }> {
  return Array.isArray(value) && value.every((row) => row && typeof row === 'object' && typeof (row as { config_key?: unknown }).config_key === 'string' && (row as { config_key: string }).config_key.trim().length > 0);
}

function validRentRows(value: unknown): value is Array<Record<string, unknown>> {
  return Array.isArray(value) && value.every((row) => row && typeof row === 'object' && !Array.isArray(row));
}

export async function handleAdminSyncPost(request: Request, deps: AdminSyncDeps = {}) {
  const createClientFn = deps.createClient ?? createClient;
  const createAdminClientFn = deps.createAdminClient ?? createAdminClient;
  const githubFetch = deps.githubFetch ?? fetch;
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => new Date().toISOString());

  let user: { id: string } | null = null;
  let adminClient: AdminSyncAdminClient | null = null;
  let githubRepo = '';
  let githubBranch = 'main';
  const githubToken = env.GITHUB_SYNC_TOKEN;

  try {
    const supabase = await createClientFn();
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser();
    if (authError || !authUser) {
      return NextResponse.json({ error: 'Unauthorized: Authentication required.' }, { status: 401 });
    }
    user = authUser;

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user!.id)
      .maybeSingle();

    if (profileError || profile?.role !== 'admin') {
      return NextResponse.json(
        { error: 'Forbidden: Only verified system administrators can execute GitHub configuration sync.' },
        { status: 403 },
      );
    }

    githubRepo = env.GITHUB_SYNC_REPO || '';
    githubBranch = env.GITHUB_SYNC_BRANCH || 'main';

    if (!githubToken || !githubRepo) {
      return NextResponse.json(
        {
          error: 'GitHub Sync not configured on server. Please set GITHUB_SYNC_TOKEN and GITHUB_SYNC_REPO environment variables.',
          configured: false,
        },
        { status: 422 },
      );
    }
    if (!GITHUB_REPO_PATTERN.test(githubRepo) || !GITHUB_BRANCH_PATTERN.test(githubBranch)) {
      return NextResponse.json({ error: 'GitHub sync configuration is invalid.' }, { status: 422 });
    }

    try {
      adminClient = createAdminClientFn();
    } catch {
      return NextResponse.json({ error: 'Admin database client is not configured.' }, { status: 500 });
    }

    const { data: configRows, error: configError } = await adminClient
      .from('system_config')
      .select('config_key, description, payload, updated_at');

    if (configError) {
      await recordAudit(adminClient!, {
        actor_id: user!.id,
        repository: githubRepo,
        branch: githubBranch,
        status: 'failed',
        exported_keys: [],
        error_message: redactSecrets(`Configuration query failed: ${configError instanceof Error ? configError.message : String(configError)}`, [githubToken]),
      });
      return NextResponse.json({ error: 'Failed to fetch system configuration.' }, { status: 500 });
    }

    const { data: rentRows, error: rentError } = await adminClient
      .from('rent_cache')
      .select('city, area, rent_per_sqft_pkr, sample_size, scraped_at, recorded_at, provenance, confidence, notes')
      .limit(100);

    if (rentError) {
      const exportedKeys = validConfigRows(configRows) ? configRows.map((row) => row.config_key).concat('rent_cache_snapshot') : ['rent_cache_snapshot'];
      await recordAudit(adminClient!, {
        actor_id: user!.id,
        repository: githubRepo,
        branch: githubBranch,
        status: 'failed',
        exported_keys: exportedKeys,
        error_message: redactSecrets(`Rent cache query failed: ${rentError instanceof Error ? rentError.message : String(rentError)}`, [githubToken]),
      });
      return NextResponse.json({ error: 'Failed to fetch rent cache snapshot.' }, { status: 500 });
    }

    if (!validConfigRows(configRows) || !validRentRows(rentRows)) {
      await recordAudit(adminClient!, {
        actor_id: user!.id,
        repository: githubRepo,
        branch: githubBranch,
        status: 'failed',
        exported_keys: [],
        error_message: 'Invalid or incomplete export data.',
      });
      return NextResponse.json({ error: 'Invalid or incomplete export data.' }, { status: 422 });
    }

    const timestamp = now();
    const exportedKeys = configRows.map((row) => row.config_key).concat('rent_cache_snapshot');

    const exportPayload = {
      system: 'AI-Powered E-Commerce Feasibility Advisor',
      schema_version: '2.0',
      exported_at: timestamp,
      configuration: {
        items: configRows.reduce<Record<string, unknown>>((acc, row) => {
          acc[row.config_key] = {
            description: row.description,
            data: row.payload,
            updated_at: row.updated_at,
          };
          return acc;
        }, {}),
        rent_cache_snapshot: {
          note: 'Curated rent estimates are labelled manual_estimate; scraped_at is a legacy column and recorded_at is the curation timestamp when present.',
          rows: rentRows,
        },
      },
    };

    const serialized = JSON.stringify(exportPayload, null, 2);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_EXPORT_BYTES) {
      await recordAudit(adminClient!, {
        actor_id: user!.id,
        repository: githubRepo,
        branch: githubBranch,
        status: 'failed',
        exported_keys: exportedKeys,
        error_message: 'Export payload exceeds the maximum allowed size.',
      });
      return NextResponse.json({ error: 'Export payload is too large.' }, { status: 413 });
    }

    const latestFilePath = 'config/latest-system-config.json';
    const contentEncoded = Buffer.from(serialized).toString('base64');
    const commitMessage = `chore(config): automated system configuration sync at ${timestamp} [FR-1.6]`;

    let latestSha: string | undefined;
    const getFileUrl = `https://api.github.com/repos/${githubRepo}/contents/${latestFilePath}?ref=${encodeURIComponent(githubBranch)}`;
    const getResponse = await githubFetch(getFileUrl, {
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'FeasibilityAdvisor-Sync/2.0',
      },
    });

    if (!getResponse.ok && getResponse.status !== 404) {
      const message = await safeResponseMessage(getResponse, [githubToken]);
      await recordAudit(adminClient!, {
        actor_id: user!.id,
        repository: githubRepo,
        branch: githubBranch,
        status: 'failed',
        exported_keys: exportedKeys,
        error_message: message,
      });
      return NextResponse.json(
        { success: false, error: message, repository: githubRepo },
        { status: 502 },
      );
    }
    if (getResponse.ok) {
      const fileJson = await getResponse.json().catch(() => null);
      if (typeof fileJson?.sha === 'string') latestSha = fileJson.sha;
    }

    const pushUrl = `https://api.github.com/repos/${githubRepo}/contents/${latestFilePath}`;
    const pushResponse = await githubFetch(pushUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'FeasibilityAdvisor-Sync/2.0',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: commitMessage,
        content: contentEncoded,
        branch: githubBranch,
        ...(latestSha ? { sha: latestSha } : {}),
      }),
    });

    const pushResult = await pushResponse.json().catch(() => ({}));
    if (!pushResponse.ok) {
      const message = redactSecrets(
        String(pushResult?.message || pushResult?.error || `GitHub API error (HTTP ${pushResponse.status})`),
        [githubToken],
      );
      await recordAudit(adminClient!, {
        actor_id: user!.id,
        repository: githubRepo,
        branch: githubBranch,
        status: 'failed',
        exported_keys: exportedKeys,
        error_message: message,
      });
      return NextResponse.json(
        { success: false, error: message, repository: githubRepo },
        { status: 502 },
      );
    }

    const commitSha = pushResult.commit?.sha || pushResult.content?.sha;

    const auditResult = await recordAudit(adminClient!, {
      actor_id: user!.id,
      repository: githubRepo,
      branch: githubBranch,
      commit_sha: commitSha,
      status: 'success',
      exported_keys: exportedKeys,
    });

    if (!auditResult.ok) {
      return NextResponse.json(
        {
          success: false,
          github_success: true,
          audit_recorded: false,
          repository: githubRepo,
          branch: githubBranch,
          commit_sha: commitSha,
          timestamp,
          exported_keys: exportedKeys,
          error: `GitHub sync succeeded, but audit log recording failed: ${auditResult.error}`,
        },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      github_success: true,
      audit_recorded: true,
      repository: githubRepo,
      branch: githubBranch,
      commit_sha: commitSha,
      timestamp,
      exported_keys: exportedKeys,
      message: 'System configuration synced to GitHub repository successfully.',
    });
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : 'Unknown sync error', [githubToken]);
    if (adminClient && user && githubRepo) {
      await recordAudit(adminClient!, {
        actor_id: user!.id,
        repository: githubRepo,
        branch: githubBranch,
        status: 'failed',
        exported_keys: [],
        error_message: message,
      });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
