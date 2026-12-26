/**
 * Specialist 1 — Market Research Analyst (deterministic baseline) and
 * Market Research AI Agent (optional model-backed mode).
 *
 * Reads only stored Module 3 collection evidence and Module 4 engineered
 * features. Missing observations stay explicitly unavailable; no demand,
 * competitor or location figure is ever inferred. When model execution is
 * enabled the deterministic baseline becomes the evidence catalog for an
 * independent market-research model inference.
 */
import type {
  AdvisoryAgentContext,
  AgentDescriptor,
  AgentFinding,
  SpecialistAgent,
  SpecialistAgentResult,
} from './types';
import {
  buildAgentResult,
  featureRef,
  inputRef,
  localized,
  makeFinding,
  runRef,
} from './helpers';
import {
  buildSpecialistInputSchema,
  buildSpecialistModelPayload,
  buildSpecialistOutputSchema,
  executeSpecialistModel,
  SPECIALIST_OUTPUT_CONTRACT,
  type SpecialistModelSpec,
} from './model-execution';

const DESCRIPTOR: AgentDescriptor = {
  id: 'market_research',
  name: 'Market Research Analyst',
  role: 'Interprets stored demand, competition, and catchment evidence from Module 3 collection and Module 4 engineered features.',
  version: 'v1.0',
};

const LIMITATIONS = [
  'Market findings use only stored Module 3/4 evidence; no live provider call is made during advisory generation.',
  'Demand and saturation thresholds are reviewed planning boundaries, not calibrated forecasts.',
];

function runDeterministic(context: AdvisoryAgentContext): SpecialistAgentResult {
  const features = context.features;
  const inputRefs = [
    `projects:${context.project.id}`,
    `feasibility_run:${context.feasibility.run_id}`,
    `project_features:${context.processing_run_id ?? 'unavailable'}`,
  ];

  if (!features) {
    return buildAgentResult({
      descriptor: DESCRIPTOR,
      context,
      status: 'unavailable',
      summary: localized(
        'No processed market evidence is stored for this feasibility run. Demand, competition, and trend insights remain unavailable until data collection and feature processing complete.',
        'Is feasibility run ke liye processed market evidence store nahi hui. Demand, competition aur trend insights tab tak available nahi jab tak data collection aur feature processing mukammal na ho.',
      ),
      findings: [
        makeFinding({
          id: 'market_research:evidence_unavailable',
          claim_key: 'market:evidence_unavailable',
          category: 'market',
          direction: 'unavailable',
          title: localized('Market evidence unavailable', 'Market evidence available nahi'),
          description: localized(
            'The processed feature record is missing, so no market conclusion is produced.',
            'Processed feature record mojood nahi, is liye koi market natija nahi nikala gaya.',
          ),
          evidence: [featureRef('project_features', null), runRef('feasibility_run', context.feasibility.run_id)],
        }),
      ],
      metrics: {
        avg_demand_index: null,
        saturation_index: null,
        trend_slope_score: null,
        competitors_count: null,
        avg_competitor_rating: null,
        population: null,
        internet_penetration_pct: null,
        ecommerce_growth_rate_pct: null,
        budget_ratio: null,
        rent_to_budget_ratio: null,
      },
      sections: {},
      limitations: [...LIMITATIONS, 'No processed feature record exists for the linked feasibility run.'],
      confidence: 'unknown',
      inputRefs,
      engineVersions: ['feature-engine:v1.1-fr4'],
    });
  }

  const findings: AgentFinding[] = [];
  const demandIndex = features.avg_demand_index;
  const saturationIndex = features.saturation_index;
  const trendScore = features.trend_slope_score;
  const trendSlope = features.trend_slope;
  const competitorsCount = features.competitors_count;
  const avgRating = features.avg_competitor_rating;
  const internetPct = features.internet_penetration_pct;
  const ecommerceGrowth = features.ecommerce_growth_rate_pct;

  if (demandIndex === null) {
    findings.push(
      makeFinding({
        id: 'market_research:demand_unavailable',
        claim_key: 'demand:search_interest',
        category: 'demand',
        direction: 'unavailable',
        title: localized('Search demand unavailable', 'Search demand available nahi'),
        description: localized(
          'No in-scope demand observation is stored. Market interest must not be assumed.',
          'Is scope me demand observation store nahi hui. Market interest ka andaza nahi lagana chahiye.',
        ),
        evidence: [featureRef('avg_demand_index', null)],
      }),
    );
  } else if (demandIndex > 60) {
    findings.push(
      makeFinding({
        id: 'market_research:demand_strong',
        claim_key: 'demand:search_interest',
        category: 'demand',
        direction: 'positive',
        title: localized('Strong search demand', 'Search demand bohat achi'),
        description: localized(
          `The stored average demand index is ${demandIndex}/100, above the reviewed 60-point boundary.`,
          `Stored average demand index ${demandIndex}/100 hai, reviewed 60-point limit se upar.`,
        ),
        evidence: [featureRef('avg_demand_index', demandIndex)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'market_research:demand_weak',
        claim_key: 'demand:search_interest',
        category: 'demand',
        direction: 'negative',
        title: localized('Modest search demand', 'Search demand thori kam'),
        description: localized(
          `The stored average demand index is ${demandIndex}/100, at or below the reviewed 60-point boundary.`,
          `Stored average demand index ${demandIndex}/100 hai, reviewed 60-point limit par ya neeche.`,
        ),
        evidence: [featureRef('avg_demand_index', demandIndex)],
      }),
    );
  }

  if (trendScore === null) {
    findings.push(
      makeFinding({
        id: 'market_research:trend_unavailable',
        claim_key: 'demand:trend_direction',
        category: 'demand',
        direction: 'unavailable',
        title: localized('Demand trend unavailable', 'Demand trend available nahi'),
        description: localized(
          'No usable in-scope trend series is stored; trend direction is not inferred.',
          'Koi usable in-scope trend series store nahi hui; trend direction ka andaza nahi lagaya gaya.',
        ),
        evidence: [featureRef('trend_slope_score', null)],
      }),
    );
  } else if (trendScore < 0) {
    findings.push(
      makeFinding({
        id: 'market_research:trend_declining',
        claim_key: 'demand:trend_direction',
        category: 'demand',
        direction: 'negative',
        title: localized('Declining demand trend', 'Demand trend gir raha hai'),
        description: localized(
          `The stored in-scope trend direction is ${trendSlope ?? 'declining'} (slope score ${trendScore}).`,
          `Stored in-scope trend direction ${trendSlope ?? 'declining'} hai (slope score ${trendScore}).`,
        ),
        evidence: [featureRef('trend_slope_score', trendScore), featureRef('trend_slope', trendSlope)],
      }),
    );
  } else if (trendScore > 0) {
    findings.push(
      makeFinding({
        id: 'market_research:trend_growing',
        claim_key: 'demand:trend_direction',
        category: 'demand',
        direction: 'positive',
        title: localized('Growing demand trend', 'Demand trend barh raha hai'),
        description: localized(
          `The stored in-scope trend direction is ${trendSlope ?? 'growing'} (slope score ${trendScore}).`,
          `Stored in-scope trend direction ${trendSlope ?? 'growing'} hai (slope score ${trendScore}).`,
        ),
        evidence: [featureRef('trend_slope_score', trendScore), featureRef('trend_slope', trendSlope)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'market_research:trend_stable',
        claim_key: 'demand:trend_direction',
        category: 'demand',
        direction: 'neutral',
        title: localized('Stable demand trend', 'Demand trend stable hai'),
        description: localized(
          'The stored in-scope demand trend is flat (slope score 0).',
          'Stored in-scope demand trend flat hai (slope score 0).',
        ),
        evidence: [featureRef('trend_slope_score', trendScore), featureRef('trend_slope', trendSlope)],
      }),
    );
  }

  if (saturationIndex === null) {
    findings.push(
      makeFinding({
        id: 'market_research:saturation_unavailable',
        claim_key: 'competition:saturation_index',
        category: 'competition',
        direction: 'unavailable',
        title: localized('Competition density unavailable', 'Competition density available nahi'),
        description: localized(
          'The saturation index cannot be computed without a valid in-scope population observation.',
          'Valid in-scope population observation ke bina saturation index nahi ban sakta.',
        ),
        evidence: [featureRef('saturation_index', null)],
      }),
    );
  } else if (saturationIndex > 75) {
    findings.push(
      makeFinding({
        id: 'market_research:saturation_high',
        claim_key: 'competition:saturation_index',
        category: 'competition',
        direction: 'negative',
        title: localized('High competition density', 'Competition bohat zayada hai'),
        description: localized(
          `The saturation index is ${saturationIndex}/100, above the reviewed crowded boundary of 75.`,
          `Saturation index ${saturationIndex}/100 hai, reviewed crowded limit 75 se upar.`,
        ),
        evidence: [featureRef('saturation_index', saturationIndex)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'market_research:saturation_manageable',
        claim_key: 'competition:saturation_index',
        category: 'competition',
        direction: 'positive',
        title: localized('Manageable competition density', 'Competition manageable hai'),
        description: localized(
          `The saturation index is ${saturationIndex}/100, within the reviewed boundary of 75.`,
          `Saturation index ${saturationIndex}/100 hai, reviewed limit 75 ke andar.`,
        ),
        evidence: [featureRef('saturation_index', saturationIndex)],
      }),
    );
  }

  if (competitorsCount === null) {
    findings.push(
      makeFinding({
        id: 'market_research:competitors_unavailable',
        claim_key: 'competition:competitor_count',
        category: 'competition',
        direction: 'unavailable',
        title: localized('Competitor count unavailable', 'Competitors ki tadaad available nahi'),
        description: localized(
          'No stored competitor count exists for this processing run.',
          'Is processing run ke liye stored competitor count mojood nahi.',
        ),
        evidence: [featureRef('competitors_count', null)],
      }),
    );
  } else if (competitorsCount === 0) {
    findings.push(
      makeFinding({
        id: 'market_research:competitors_zero',
        claim_key: 'competition:competitor_count',
        category: 'competition',
        direction: 'neutral',
        title: localized('No competitor records stored', 'Koi competitor record store nahi'),
        description: localized(
          'No competitor POIs are stored for the collection scope. Verify collection coverage before treating this as an open market.',
          'Collection scope me koi competitor POI store nahi. Isay open market samajhne se pehle collection coverage verify karein.',
        ),
        evidence: [featureRef('competitors_count', 0)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'market_research:competitors_counted',
        claim_key: 'competition:competitor_count',
        category: 'competition',
        direction: 'neutral',
        title: localized(`${competitorsCount} local competitors recorded`, `${competitorsCount} local competitors record hue`),
        description: localized(
          features.competitor_density_per_km2 !== null
            ? `Stored competitor density is ${features.competitor_density_per_km2} competitors per square kilometre.`
            : 'Stored competitor count is available; density could not be derived.',
          features.competitor_density_per_km2 !== null
            ? `Stored competitor density ${features.competitor_density_per_km2} competitors per square kilometre hai.`
            : 'Stored competitor count available hai; density derive nahi ho saki.',
        ),
        evidence: [
          featureRef('competitors_count', competitorsCount),
          featureRef('competitor_density_per_km2', features.competitor_density_per_km2),
        ],
      }),
    );
  }

  if (avgRating === null) {
    findings.push(
      makeFinding({
        id: 'market_research:rating_unavailable',
        claim_key: 'competition:competitor_rating',
        category: 'competition',
        direction: 'unavailable',
        title: localized('Competitor rating evidence unavailable', 'Competitor rating evidence available nahi'),
        description: localized(
          'No valid competitor ratings are stored. Sparse ratings are omitted, not imputed to zero.',
          'Koi valid competitor rating store nahi hui. Sparse ratings ko zero nahi mana jata.',
        ),
        evidence: [featureRef('avg_competitor_rating', null)],
      }),
    );
  } else {
    findings.push(
      makeFinding({
        id: 'market_research:rating_average',
        claim_key: 'competition:competitor_rating',
        category: 'competition',
        direction: 'neutral',
        title: localized(`Average competitor rating ${avgRating}/5`, `Average competitor rating ${avgRating}/5`),
        description: localized(
          'Average is computed only from competitor records that include a valid rating.',
          'Average sirf un competitor records se banta hai jin me valid rating mojood hai.',
        ),
        evidence: [featureRef('avg_competitor_rating', avgRating)],
      }),
    );
  }

  if (internetPct !== null || ecommerceGrowth !== null) {
    findings.push(
      makeFinding({
        id: 'market_research:digital_context',
        claim_key: 'market:digital_context',
        category: 'market',
        direction: 'neutral',
        title: localized('Stored digital adoption context', 'Stored digital adoption context'),
        description: localized(
          `Stored regional context: internet penetration ${internetPct ?? 'N/A'}% and e-commerce growth ${ecommerceGrowth ?? 'N/A'}%.`,
          `Stored regional context: internet penetration ${internetPct ?? 'N/A'}% aur e-commerce growth ${ecommerceGrowth ?? 'N/A'}%.`,
        ),
        evidence: [
          featureRef('internet_penetration_pct', internetPct),
          featureRef('ecommerce_growth_rate_pct', ecommerceGrowth),
        ],
      }),
    );
  }

  const locationLabel =
    [context.project.target_location, context.project.city].filter(Boolean).join(', ') ||
    'not declared';
  findings.push(
    makeFinding({
      id: 'market_research:location_unavailable',
      claim_key: 'location:spatial_recommendation',
      category: 'location',
      direction: 'unavailable',
      title: localized('Location recommendation unavailable', 'Jagah ki tajweez available nahi'),
      description: localized(
        `Location assessment is limited to the declared area (${locationLabel}). No verified comparable spatial dataset is available for commercial hubs, so no location ranking is produced.`,
        `Jagah ka jaiza sirf declared area (${locationLabel}) tak mehdood hai. Commercial hubs ka verified comparable spatial data available nahi, is liye ranking nahi di gayi.`,
      ),
      evidence: [
        inputRef('target_location', context.project.target_location),
        inputRef('city', context.project.city),
      ],
    }),
  );

  const hasNumericFeature = [
    demandIndex,
    saturationIndex,
    trendScore,
    competitorsCount,
    avgRating,
    internetPct,
    ecommerceGrowth,
  ].some((value) => value !== null);

  const confidence =
    demandIndex !== null && saturationIndex !== null
      ? 'medium'
      : hasNumericFeature
        ? 'low'
        : 'unknown';

  const categoryLabel = context.project.category ?? 'declared category';
  return buildAgentResult({
    descriptor: DESCRIPTOR,
    context,
    status: hasNumericFeature ? 'completed' : 'unavailable',
    summary: hasNumericFeature
      ? localized(
          `Stored market evidence for ${categoryLabel}: demand index ${demandIndex ?? 'N/A'}/100, saturation index ${saturationIndex ?? 'N/A'}/100, trend ${trendSlope ?? 'unavailable'}, recorded competitors ${competitorsCount ?? 'N/A'}.`,
          `${categoryLabel} ke liye stored market evidence: demand index ${demandIndex ?? 'N/A'}/100, saturation index ${saturationIndex ?? 'N/A'}/100, trend ${trendSlope ?? 'unavailable'}, recorded competitors ${competitorsCount ?? 'N/A'}.`,
        )
      : localized(
          'A processed feature record exists but contains no usable market observations, so no market conclusion is produced.',
          'Processed feature record mojood hai lekin koi usable market observation nahi, is liye koi market natija nahi nikala gaya.',
        ),
    findings,
    metrics: {
      avg_demand_index: demandIndex,
      saturation_index: saturationIndex,
      trend_slope_score: trendScore,
      trend_slope: trendSlope,
      competitors_count: competitorsCount,
      competitor_density_per_km2: features.competitor_density_per_km2,
      avg_competitor_rating: avgRating,
      population: features.population,
      internet_penetration_pct: internetPct,
      ecommerce_growth_rate_pct: ecommerceGrowth,
      budget_ratio: features.budget_ratio,
      rent_to_budget_ratio: features.rent_to_budget_ratio,
      feature_version: features.feature_version,
    },
    sections: {
      feature_context: features,
      location_label: locationLabel,
    },
    limitations: [
      ...LIMITATIONS,
      ...(competitorsCount === null
        ? ['Competitor coverage could not be confirmed because no competitor count is stored.']
        : []),
    ],
    confidence,
    inputRefs,
    engineVersions: [features.feature_version ? `feature-engine:${features.feature_version}` : 'feature-engine:v1.1-fr4'],
  });
}

export const MARKET_RESEARCH_MODEL_SPEC: SpecialistModelSpec = {
  task: 'advisory_market_research',
  systemPrompt:
    'You are the Market Research AI Agent (market_research) in a Pakistan-focused SME feasibility advisor. ' +
    'You interpret ONLY the stored market evidence in the payload: demand index, search-trend direction and slope score, ' +
    'competitor count, density and average rating, saturation index, population, internet penetration, e-commerce growth, ' +
    'and budget/rent context. Explain what this stored demand, competition, saturation and digital-adoption evidence implies ' +
    'for entering the declared category at the declared location. Do not produce financial modeling, pricing or operational ' +
    'checklists; other specialists cover those. Keep location assessment explicitly unavailable unless the payload contains ' +
    'verified comparable spatial data for commercial hubs (it does not). ' +
    'Allowed finding categories are market, demand, competition, location. ' +
    SPECIALIST_OUTPUT_CONTRACT,
  inputSchema: buildSpecialistInputSchema('market_research'),
  outputSchema: buildSpecialistOutputSchema(['market', 'demand', 'competition', 'location']),
  allowedCategories: ['market', 'demand', 'competition', 'location'],
  buildPayload: buildSpecialistModelPayload,
};

async function run(context: AdvisoryAgentContext): Promise<SpecialistAgentResult> {
  return executeSpecialistModel({
    descriptor: DESCRIPTOR,
    spec: MARKET_RESEARCH_MODEL_SPEC,
    context,
    baseline: runDeterministic(context),
  });
}

export const marketResearchAgent: SpecialistAgent = {
  descriptor: DESCRIPTOR,
  run,
};
