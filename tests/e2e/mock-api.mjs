/**
 * Mock application API used by the Playwright E2E journey (mocked test double).
 *
 * Serves the subset of `/api/projects/**`, `/api/dashboard/metrics` and
 * `/api/stores/**` endpoints required by the entrepreneur journey. Responses
 * mirror the contracts the frontend consumes and always carry a mock marker.
 *
 * This file is test-only and never imported by application code.
 */
import { readJsonBody, sendJson, sendRaw } from './mock-http.mjs';
import {
  MOCK_LABEL,
  STOREFRONT_CONFLICT_MESSAGE,
  STOREFRONT_INELIGIBLE_MESSAGE,
  buildAdvisoryReport,
  buildAttemptDetail,
  buildComparison,
  buildCompetitorPage,
  buildDashboardMetrics,
  buildExportFile,
  buildRentMap,
  buildSimulation,
  isoAt,
} from './mock-builders.mjs';
import {
  confirmAttempt,
  createAttempt,
  createProject,
  createStoreForProject,
  ensurePreliminary,
  findAttempt,
  findStoreById,
  getAttempts,
  getResources,
  listProjectsForUser,
  markAttemptPreliminaryReady,
  nextId,
  primaryAttempt,
  primaryResources,
  resolveUserFromRequest,
  resourcesKey,
  state,
  updateProject,
} from './mock-state.mjs';

const MOCK_HEADERS = { 'X-Mock-Test-Double': 'true' };

function ok(res, payload, status = 200) {
  sendJson(res, status, payload, MOCK_HEADERS);
}

function fail(res, status, error, extra = {}) {
  sendJson(res, status, { error, mock: true, ...extra }, MOCK_HEADERS);
}

async function parseBody(req, res) {
  try {
    return await readJsonBody(req);
  } catch (err) {
    fail(res, 400, err instanceof Error ? err.message : 'Invalid request body.');
    return null;
  }
}

function loadProject(res, projectId, user, { ownerOnly = false } = {}) {
  const project = state.projects.get(projectId);
  if (!project) {
    fail(res, 404, 'Project not found.');
    return null;
  }
  const isOwner = project.owner_id === user.id;
  const isAdmin = user.role === 'admin';
  if (!isOwner && !isAdmin) {
    fail(res, 403, 'Access denied: you do not have permission to access this project.');
    return null;
  }
  if (ownerOnly && !isOwner) {
    fail(res, 403, 'Access denied: only the project owner can perform this action.');
    return null;
  }
  return project;
}

function submitValidationDetails(project) {
  const details = {};
  if (!project.category) details.category = 'Primary commercial category is required.';
  if (!project.target_location) details.target_location = 'Target location is required.';
  if (!project.region) details.region = 'Region is required.';
  if (!project.district) details.district = 'District is required.';
  if (!project.city) details.city = 'City / tehsil is required.';
  if (project.lat == null || project.lng == null) {
    details.coordinates = 'Coordinates are required before submission.';
  }
  if (!(Number(project.budget_amount) > 0)) {
    details.budget_amount = 'Budget must be greater than zero.';
  }
  return details;
}

function projectPreliminary(projectId) {
  const fromProject = state.preliminaries.get(projectId);
  if (fromProject) return fromProject;
  const attempt = primaryAttempt(projectId);
  const resources = attempt ? getResources(projectId, attempt.id) : null;
  return resources?.preliminary || attempt?.preliminary_result || null;
}

function attemptConfirmPayload(project, attempt, resources, message) {
  const feasibilityRun = resources?.feasibilityRun || attempt?.detailed_result || null;
  const collectionRun = resources?.collectionRun || null;
  const snapshot = resources?.snapshot || null;
  return {
    message,
    confirmed: true,
    confirmed_category: attempt?.confirmed_category || project.confirmed_category || project.category,
    category: attempt?.category || project.category,
    project,
    report_id: feasibilityRun?.id || attempt?.feasibility_report_id || null,
    attempt_id: attempt?.id || null,
    attempt: attempt || null,
    preliminary: resources?.preliminary || attempt?.preliminary_result || null,
    collection: collectionRun
      ? { id: collectionRun.id, status: collectionRun.status, snapshot_id: snapshot?.id || null }
      : null,
    mock: true,
    mock_label: MOCK_LABEL,
  };
}

async function handleProjectRoute(req, res, url, user, project, rest, method) {
  const projectId = project.id;
  const resources = primaryResources(projectId);
  const primary = primaryAttempt(projectId);

  // POST /api/projects/:id/submit
  if (rest.length === 1 && rest[0] === 'submit') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can submit this project.');
    }
    if (project.status === 'completed') {
      return fail(res, 409, 'This project has already been submitted and confirmed.');
    }
    if (project.status !== 'preliminary_ready') {
      const details = submitValidationDetails(project);
      if (Object.keys(details).length > 0) {
        return fail(
          res,
          400,
          'Project inputs are incomplete. Complete the wizard before generating a preliminary assessment.',
          { details },
        );
      }
      project.status = 'preliminary_ready';
      project.submitted_at = project.submitted_at || isoAt();
      project.updated_at = isoAt();
    } else {
      const details = submitValidationDetails(project);
      if (Object.keys(details).length > 0) {
        return fail(res, 400, 'Project inputs are incomplete.', { details });
      }
    }

    let attempt = primaryAttempt(projectId);
    if (!attempt) attempt = createAttempt(project, 'draft');
    let preliminary = getResources(projectId, attempt.id)?.preliminary || null;
    if (!preliminary || attempt.status === 'draft') {
      preliminary = markAttemptPreliminaryReady(project, attempt);
      project.preliminary_assessment_id = preliminary.id;
      project.updated_at = isoAt();
    }
    return ok(res, {
      message: 'Preliminary assessment is ready for explicit confirmation.',
      stage: 'preliminary',
      status: 'preliminary_ready',
      preliminary_assessment_id: preliminary.id,
      preliminary,
      project,
      attempt_id: attempt.id,
      collection_started: false,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  // GET /api/projects/:id/preliminary
  if (rest.length === 1 && rest[0] === 'preliminary') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return ok(res, {
      preliminary: projectPreliminary(projectId),
      preliminary_confirmed_at: project.preliminary_confirmed_at ?? null,
      preliminary_confirmed_category: project.preliminary_confirmed_category ?? null,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  // POST /api/projects/:id/confirm
  if (rest.length === 1 && rest[0] === 'confirm') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can confirm this assessment.');
    }
    const body = await parseBody(req, res);
    if (!body) return;

    if (project.status === 'completed' && project.preliminary_confirmed_at) {
      const existingAttempt = primaryAttempt(projectId);
      const existingResources = existingAttempt ? getResources(projectId, existingAttempt.id) : null;
      return ok(res, {
        ...attemptConfirmPayload(
          project,
          existingAttempt,
          existingResources,
          'Preliminary assessment already confirmed.',
        ),
        confirmed: true,
        confirmed_category: project.preliminary_confirmed_category || project.confirmed_category || project.category,
      });
    }

    if (body.confirmed !== true) {
      return fail(res, 400, 'Explicit confirmation is required before detailed analysis can start.');
    }
    if (!body.confirmed_category || body.confirmed_category !== project.category) {
      return fail(res, 400, 'Confirmed category must match the project category.');
    }
    if (project.status !== 'preliminary_ready') {
      return fail(res, 409, 'Generate the preliminary assessment before confirming.');
    }
    let attempt = primaryAttempt(projectId);
    if (!attempt) return fail(res, 409, 'No feasibility attempt exists for this project yet.');
    if (attempt.status === 'draft' || !getResources(projectId, attempt.id)?.preliminary) {
      markAttemptPreliminaryReady(project, attempt);
    }
    const confirmedResources = confirmAttempt(project, attempt, body.confirmed_category);
    const now = isoAt();
    project.status = 'completed';
    project.confirmed_category = body.confirmed_category;
    project.preliminary_confirmed_category = body.confirmed_category;
    project.preliminary_confirmed_at = project.preliminary_confirmed_at || now;
    project.preliminary_assessment_id = attempt.preliminary_assessment_id || project.preliminary_assessment_id;
    project.updated_at = now;

    return ok(res, attemptConfirmPayload(project, attempt, confirmedResources, 'Preliminary assessment confirmed. Detailed data aggregation started.'));
  }

  // /api/projects/:id/attempts...
  if (rest.length >= 1 && rest[0] === 'attempts') {
    return handleAttemptsRoute(req, res, url, user, project, rest.slice(1), method);
  }

  // /api/projects/:id/feasibility
  if (rest.length === 1 && rest[0] === 'feasibility') {
    if (method === 'GET') {
      return ok(res, { data: resources?.feasibilityRun || null, mock: true, mock_label: MOCK_LABEL });
    }
    if (method === 'POST') {
      if (project.owner_id !== user.id) {
        return fail(res, 403, 'Access denied: only the project owner can score this project.');
      }
      const body = await parseBody(req, res);
      if (!body) return;
      if (!resources?.feasibilityRun) {
        return fail(res, 409, 'No completed processing run is available. Process this project’s data before scoring.');
      }
      return ok(res, { data: resources.feasibilityRun, mock: true, mock_label: MOCK_LABEL });
    }
    return fail(res, 405, 'Method not allowed.');
  }

  // /api/projects/:id/features
  if (rest.length === 1 && rest[0] === 'features') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return ok(res, {
      features: resources?.features || null,
      latest_run: resources?.processingRun || null,
      collection_run: resources?.collectionRun || null,
      aggregation_snapshot: resources?.snapshot || null,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  // /api/projects/:id/market-data
  if (rest.length === 1 && rest[0] === 'market-data') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return ok(res, { observations: [], demand_trend: null, mock: true, mock_label: MOCK_LABEL });
  }

  // /api/projects/:id/competitors
  if (rest.length === 1 && rest[0] === 'competitors') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    const page = Number(url.searchParams.get('page')) || 1;
    const limit = Number(url.searchParams.get('limit')) || 50;
    return ok(res, buildCompetitorPage(page, limit));
  }

  // /api/projects/:id/rent-map
  if (rest.length === 1 && rest[0] === 'rent-map') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return ok(res, buildRentMap(project));
  }

  // /api/projects/:id/costs
  if (rest.length === 1 && rest[0] === 'costs') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return ok(res, { costs: [], mock: true, mock_label: MOCK_LABEL });
  }

  // /api/projects/:id/collection
  if (rest.length === 1 && rest[0] === 'collection') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return ok(res, {
      latest_run: resources?.collectionRun || null,
      active_snapshot: resources?.snapshot || null,
      latest_attempt: primary ? { id: primary.id, attempt_number: primary.attempt_number, status: primary.status } : null,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  // /api/projects/:id/collect
  if (rest.length === 1 && rest[0] === 'collect') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can collect data.');
    }
    const body = await parseBody(req, res);
    if (!body) return;
    if (!resources?.snapshot) {
      return fail(res, 409, 'Confirm the preliminary assessment before collecting market data.');
    }
    return ok(res, {
      reused_snapshot: true,
      snapshot_status: 'reused',
      message: 'Fresh aggregation snapshot reused; providers were not called again.',
      latest_run: resources.collectionRun || null,
      active_snapshot: resources.snapshot,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  // /api/projects/:id/process
  if (rest.length === 1 && rest[0] === 'process') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can process data.');
    }
    const body = await parseBody(req, res);
    if (!body) return;
    if (!resources?.snapshot) {
      return fail(res, 409, 'No active aggregation snapshot is available to process.');
    }
    return ok(res, {
      success: true,
      features: resources.features || null,
      run: resources.processingRun || null,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  // /api/projects/:id/advisory...
  if (rest.length >= 1 && rest[0] === 'advisory') {
    return handleAdvisoryRoute(req, res, user, project, rest.slice(1), method);
  }

  // /api/projects/:id/reports/export
  if (rest.length === 2 && rest[0] === 'reports' && rest[1] === 'export') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return handleExportRoute(res, url, project);
  }

  // /api/projects/:id/store
  if (rest.length === 1 && rest[0] === 'store') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    return handleProjectStoreRoute(res, user, project);
  }

  // /api/projects/:id/attachments
  if (rest.length === 1 && rest[0] === 'attachments') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    if (project.product_file_url) {
      return ok(res, { signed_url: project.product_file_url, mock: true, mock_label: MOCK_LABEL });
    }
    return fail(res, 404, 'No attachment stored for this project (mock).');
  }

  return fail(res, 404, `Mock API route not found: ${method} /api/projects/${projectId}/${rest.join('/')}`);
}

async function handleAttemptsRoute(req, res, url, user, project, rest, method) {
  const projectId = project.id;

  // /api/projects/:id/attempts
  if (rest.length === 0) {
    if (method === 'GET') {
      const attempts = [...getAttempts(projectId)].sort((a, b) => b.attempt_number - a.attempt_number);
      return ok(res, {
        project_id: projectId,
        attempts,
        count: attempts.length,
        unavailable: false,
        mock: true,
        mock_label: MOCK_LABEL,
      });
    }
    if (method === 'POST') {
      if (project.owner_id !== user.id) {
        return fail(res, 403, 'Access denied: only the project owner can create feasibility attempts.');
      }
      const body = await parseBody(req, res);
      if (!body) return;
      if (project.status === 'draft') {
        return fail(res, 409, 'Submit the project and generate a preliminary assessment before creating another attempt.');
      }
      const attempt = createAttempt(project, 'draft');
      return ok(
        res,
        {
          message: 'Feasibility attempt created. Generate the preliminary assessment before confirmation.',
          attempt,
          attempt_id: attempt.id,
          mock: true,
          mock_label: MOCK_LABEL,
        },
        201,
      );
    }
    return fail(res, 405, 'Method not allowed.');
  }

  // /api/projects/:id/attempts/compare
  if (rest.length === 1 && rest[0] === 'compare') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    const rawIds = url.searchParams.get('ids') || '';
    const ids = rawIds
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (ids.length < 2 || ids.length > 5) {
      return fail(res, 400, 'Select between 2 and 5 attempts to compare.');
    }
    const selected = [];
    for (const id of ids) {
      const attempt = findAttempt(projectId, id);
      if (!attempt) {
        return fail(res, 400, 'One or more selected attempts do not belong to this project.');
      }
      selected.push(attempt);
    }
    return ok(res, buildComparison({ projectId, selectedAttempts: selected, generatedAt: isoAt() }));
  }

  const attemptId = rest[0];
  const attempt = findAttempt(projectId, attemptId);
  if (!attempt) return fail(res, 404, 'Feasibility attempt not found.');

  // GET /api/projects/:id/attempts/:attemptId
  if (rest.length === 1) {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    const attemptResources = getResources(projectId, attemptId) || {};
    return ok(
      res,
      buildAttemptDetail({
        projectId,
        attempt,
        resources: attemptResources,
        snapshot: attemptResources.snapshot || null,
      }),
    );
  }

  // POST /api/projects/:id/attempts/:attemptId/preliminary
  if (rest.length === 2 && rest[1] === 'preliminary') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can generate a preliminary assessment.');
    }
    const body = await parseBody(req, res);
    if (!body) return;
    const existingResources = getResources(projectId, attemptId) || {};
    if (attempt.status === 'preliminary_ready' || attempt.status === 'completed') {
      const preliminary = existingResources.preliminary || attempt.preliminary_result || ensurePreliminary(project, attempt);
      return ok(res, {
        message:
          'Preliminary assessment already generated for this attempt. Explicit confirmation is required before detailed analysis.',
        stage: 'preliminary',
        status: attempt.status,
        preliminary_assessment_id: attempt.preliminary_assessment_id || preliminary.id,
        preliminary,
        attempt,
        collection_started: false,
        mock: true,
        mock_label: MOCK_LABEL,
      });
    }
    const preliminary = markAttemptPreliminaryReady(project, attempt);
    return ok(res, {
      message: 'Preliminary assessment generated. Review and explicitly confirm before detailed analysis.',
      stage: 'preliminary',
      status: attempt.status,
      preliminary_assessment_id: preliminary.id,
      preliminary,
      attempt,
      collection_started: false,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  // POST /api/projects/:id/attempts/:attemptId/confirm
  if (rest.length === 2 && rest[1] === 'confirm') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can confirm this attempt.');
    }
    const body = await parseBody(req, res);
    if (!body) return;

    if (attempt.status === 'completed' && attempt.confirmed_at) {
      const existingResources = getResources(projectId, attemptId) || {};
      return ok(
        res,
        attemptConfirmPayload(project, attempt, existingResources, 'Preliminary assessment already confirmed for this attempt.'),
      );
    }
    if (body.confirmed !== true) {
      return fail(res, 400, 'Explicit confirmation is required before detailed analysis can start.');
    }
    if (!body.confirmed_category || body.confirmed_category !== attempt.category) {
      return fail(res, 400, 'Confirmed category must match the attempt category.');
    }
    const existingResources = getResources(projectId, attemptId) || {};
    if (!attempt.preliminary_assessment_id && !existingResources.preliminary) {
      return fail(res, 409, 'Generate the preliminary assessment for this attempt before confirming.');
    }
    const confirmedResources = confirmAttempt(project, attempt, body.confirmed_category);
    return ok(res, attemptConfirmPayload(project, attempt, confirmedResources, 'Preliminary assessment confirmed for this attempt.'));
  }

  // GET /api/projects/:id/attempts/:attemptId/report
  if (rest.length === 2 && rest[1] === 'report') {
    if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
    const attemptResources = getResources(projectId, attemptId) || {};
    return ok(res, {
      project_id: projectId,
      attempt_id: attempt.id,
      report: attemptResources.feasibilityRun || attempt.detailed_result || null,
      preliminary: attemptResources.preliminary || attempt.preliminary_result || null,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  return fail(res, 404, `Mock API route not found: ${method} /api/projects/${projectId}/attempts/${rest.join('/')}`);
}

async function handleAdvisoryRoute(req, res, user, project, rest, method) {
  const projectId = project.id;

  // /api/projects/:id/advisory
  if (rest.length === 0) {
    if (method === 'GET') {
      return ok(res, { data: state.advisories.get(projectId) || null, mock: true, mock_label: MOCK_LABEL });
    }
    if (method === 'POST') {
      if (project.owner_id !== user.id) {
        return fail(res, 403, 'Access denied: only the project owner can generate an advisory report.');
      }
      const run = primaryResources(projectId)?.feasibilityRun || null;
      if (!run) {
        return fail(res, 409, 'Generate the detailed feasibility report before requesting an advisory.');
      }
      const attempt = primaryAttempt(projectId);
      const report = buildAdvisoryReport({
        id: nextId('adv'),
        project,
        run,
        attemptId: attempt?.id || null,
        createdAt: isoAt(),
      });
      state.advisories.set(projectId, report);
      if (attempt) {
        const key = resourcesKey(projectId, attempt.id);
        const existing = state.resources.get(key) || {};
        state.resources.set(key, { ...existing, advisoryReport: report });
        attempt.advisory_report_id = report.id;
        attempt.updated_at = isoAt();
      }
      return ok(res, { data: report, mock: true, mock_label: MOCK_LABEL });
    }
    return fail(res, 405, 'Method not allowed.');
  }

  // /api/projects/:id/advisory/actions/:actionId
  if (rest.length === 2 && rest[0] === 'actions') {
    if (method !== 'PATCH') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can update advisory actions.');
    }
    const report = state.advisories.get(projectId);
    if (!report) return fail(res, 404, 'Advisory report not found.');
    const body = await parseBody(req, res);
    if (!body) return;
    const actionId = rest[1];
    const actions = report.metadata?.action_matrix || [];
    const item = actions.find((action) => action.id === actionId);
    if (!item) return fail(res, 404, 'Advisory action item not found.');
    const completed = body.completed === true;
    item.status = completed ? 'completed' : 'open';
    item.completedAt = completed ? isoAt() : null;
    return ok(res, { success: true, action: item, data: { action: item }, mock: true, mock_label: MOCK_LABEL });
  }

  // /api/projects/:id/advisory/simulation
  if (rest.length === 1 && rest[0] === 'simulation') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (project.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the project owner can run a budget simulation.');
    }
    const body = await parseBody(req, res);
    if (!body) return;
    const run = primaryResources(projectId)?.feasibilityRun || null;
    if (!run) return fail(res, 409, 'No completed feasibility report is available for simulation.');
    const budgetAmount = Number(body.budget_amount);
    if (!Number.isFinite(budgetAmount) || budgetAmount <= 0) {
      return fail(res, 400, 'Budget amount must be a positive number.');
    }
    const currency =
      typeof body.budget_currency === 'string' && body.budget_currency
        ? body.budget_currency
        : project.budget_currency;
    const simulation = buildSimulation({ budgetAmount, currency, baseScore: run.score_value });
    return ok(res, { data: simulation, mock: true, mock_label: MOCK_LABEL });
  }

  return fail(res, 404, `Mock API route not found: ${method} /api/projects/${projectId}/advisory/${rest.join('/')}`);
}

function handleExportRoute(res, url, project) {
  const kind = url.searchParams.get('kind');
  const format = url.searchParams.get('format');
  const attemptIdParam = url.searchParams.get('attempt_id');

  if (!kind) return fail(res, 400, 'Query parameter kind is required (preliminary or detailed).');
  if (kind !== 'preliminary' && kind !== 'detailed') {
    return fail(res, 400, 'Query parameter kind must be preliminary or detailed.');
  }
  if (!format) return fail(res, 400, 'Query parameter format is required (json, csv or print).');
  if (format !== 'json' && format !== 'csv' && format !== 'print') {
    return fail(res, 400, 'Query parameter format must be json, csv or print.');
  }

  const attempt = attemptIdParam
    ? findAttempt(project.id, attemptIdParam)
    : primaryAttempt(project.id);
  if (!attempt) return fail(res, 404, 'No feasibility attempt exists for this project.');

  const attemptResources = getResources(project.id, attempt.id) || {};
  const preliminary =
    attemptResources.preliminary ||
    attempt.preliminary_result ||
    (attempt.attempt_number === 1 ? projectPreliminary(project.id) : null) ||
    null;
  const run = attemptResources.feasibilityRun || attempt.detailed_result || null;

  if (kind === 'preliminary' && !preliminary) {
    return fail(res, 409, 'No preliminary assessment is available for export.');
  }
  if (kind === 'detailed' && !run) {
    return fail(res, 409, 'No detailed feasibility report is available for export.');
  }

  const file = buildExportFile({
    kind,
    format,
    project,
    attempt,
    preliminary,
    run,
    advisory: attemptResources.advisoryReport || null,
    generatedAt: isoAt(),
  });
  const disposition = format === 'print' ? 'inline' : 'attachment';
  sendRaw(res, 200, file.body, file.contentType, {
    'Content-Disposition': `${disposition}; filename="${file.filename}"`,
    'X-Mock-Test-Double': 'true',
  });
}

function handleProjectStoreRoute(res, user, project) {
  const existing = state.stores.get(project.id) || null;
  if (existing) {
    return ok(res, { store: existing, is_new: false, mock: true, mock_label: MOCK_LABEL });
  }
  if (project.owner_id !== user.id) {
    return fail(res, 403, 'Access denied: only the project owner can provision a storefront.');
  }
  if (project.status !== 'completed') {
    return fail(res, 409, STOREFRONT_INELIGIBLE_MESSAGE, { code: 'storefront_ineligible' });
  }
  const ownedProjectId = state.storeByOwner.get(project.owner_id);
  if (ownedProjectId && ownedProjectId !== project.id) {
    const ownedStore = state.stores.get(ownedProjectId) || null;
    return fail(res, 409, STOREFRONT_CONFLICT_MESSAGE, {
      code: 'storefront_conflict',
      existing_store_id: ownedStore?.id || null,
      existing_store_slug: ownedStore?.slug || null,
    });
  }
  const store = createStoreForProject(project);
  return ok(res, { store, is_new: true, mock: true, mock_label: MOCK_LABEL });
}

async function handleStoreRoute(req, res, user, storeId, section, method) {
  const store = findStoreById(storeId);
  if (!store) return fail(res, 404, 'Store not found.');
  if (store.owner_id !== user.id && user.role !== 'admin') {
    return fail(res, 403, 'Access denied: you do not have permission to access this store.');
  }

  if (section === 'publish') {
    if (method !== 'POST') return fail(res, 405, 'Method not allowed.');
    if (store.owner_id !== user.id) {
      return fail(res, 403, 'Access denied: only the store owner can publish this storefront.');
    }
    const body = await parseBody(req, res);
    if (!body) return;
    if (body.action !== 'publish' && body.action !== 'unpublish') {
      return fail(res, 400, 'Action must be publish or unpublish.');
    }
    const publish = body.action === 'publish';
    store.status = publish ? 'published' : 'draft';
    store.is_published = publish;
    store.updated_at = isoAt();
    return ok(res, {
      success: true,
      is_published: store.is_published,
      public_url: `/${store.slug}`,
      store,
      mock: true,
      mock_label: MOCK_LABEL,
    });
  }

  if (method !== 'GET') return fail(res, 405, 'Method not allowed.');

  switch (section) {
    case 'overview':
      return ok(res, {
        kpis: {
          total_revenue_pkr: 0,
          total_orders: 0,
          unfulfilled_orders_count: 0,
          active_products: 0,
          low_stock_count: 0,
          pending_orders: 0,
          total_products: 0,
          total_customers: 0,
          seo_score: null,
        },
        mock: true,
        mock_label: MOCK_LABEL,
      });
    case 'products':
      return ok(res, { products: [], mock: true, mock_label: MOCK_LABEL });
    case 'orders':
      return ok(res, { orders: [], mock: true, mock_label: MOCK_LABEL });
    case 'customers':
      return ok(res, { customers: [], mock: true, mock_label: MOCK_LABEL });
    case 'inventory':
      return ok(res, { recent_logs: [], mock: true, mock_label: MOCK_LABEL });
    case 'payments':
      return ok(res, { settings: null, mock: true, mock_label: MOCK_LABEL });
    default:
      return fail(res, 404, `Mock store route not found: ${method} /api/stores/${storeId}/${section}`);
  }
}

export async function handleApi(req, res, url) {
  const method = (req.method || 'GET').toUpperCase();
  const segments = url.pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => decodeURIComponent(segment));

  try {
    const user = resolveUserFromRequest(req);
    if (!user) {
      fail(res, 401, 'Authentication required.');
      return;
    }

    // /api/dashboard/metrics
    if (segments.length === 3 && segments[1] === 'dashboard' && segments[2] === 'metrics') {
      if (method !== 'GET') return fail(res, 405, 'Method not allowed.');
      const scope = user.role === 'admin' ? 'admin' : 'owner';
      const projects = listProjectsForUser(user);
      const attemptsByProject = new Map(projects.map((project) => [project.id, getAttempts(project.id)]));
      const advisoryProjectIds = new Set(state.advisories.keys());
      const metrics = buildDashboardMetrics({
        scope,
        generatedAt: isoAt(),
        projects,
        attemptsByProject,
        advisoryProjectIds,
      });
      return ok(res, { data: metrics, mock: true, mock_label: MOCK_LABEL });
    }

    // /api/stores/:storeId/:section
    if (segments.length === 4 && segments[1] === 'stores') {
      return await handleStoreRoute(req, res, user, segments[2], segments[3], method);
    }

    if (segments[1] !== 'projects') {
      return fail(res, 404, `Mock API route not found: ${method} ${url.pathname}`);
    }

    // /api/projects
    if (segments.length === 2) {
      if (method === 'GET') {
        return ok(res, {
          projects: listProjectsForUser(user),
          mock: true,
          mock_label: MOCK_LABEL,
        });
      }
      if (method === 'POST') {
        const body = await parseBody(req, res);
        if (!body) return;
        const project = createProject(user.id, body);
        return ok(res, { project, mock: true, mock_label: MOCK_LABEL }, 201);
      }
      return fail(res, 405, 'Method not allowed.');
    }

    const projectId = segments[2];
    const rest = segments.slice(3);
    const project = loadProject(res, projectId, user, {
      ownerOnly: method !== 'GET' && method !== 'HEAD',
    });
    if (!project) return;

    if (rest.length === 0) {
      if (method === 'GET') {
        return ok(res, { project, mock: true, mock_label: MOCK_LABEL });
      }
      if (method === 'PATCH') {
        const body = await parseBody(req, res);
        if (!body) return;
        updateProject(project, body);
        return ok(res, { project, mock: true, mock_label: MOCK_LABEL });
      }
      if (method === 'DELETE') {
        if (project.status !== 'draft') {
          return fail(res, 409, 'Only draft projects can be deleted.');
        }
        state.projects.delete(project.id);
        state.attempts.delete(project.id);
        for (const key of [...state.resources.keys()]) {
          if (key.startsWith(`${project.id}:`)) state.resources.delete(key);
        }
        state.preliminaries.delete(project.id);
        state.advisories.delete(project.id);
        return ok(res, { success: true, deleted_id: project.id, mock: true, mock_label: MOCK_LABEL });
      }
      return fail(res, 405, 'Method not allowed.');
    }

    return await handleProjectRoute(req, res, url, user, project, rest, method);
  } catch (err) {
    fail(res, 500, 'Mock API internal error.', {
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}
