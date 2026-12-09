"""Phase 4 target/feature/configuration governance package.

Public API is intentionally small; import the specific module when a caller
needs a detail (leakage report, feature schema, eligibility report).
"""

from governance.config_registry import (
    ACTIVATION_POLICY,
    MODEL_CONFIG_REGISTRY_VERSION,
    PREPROCESSING_CONTRACT,
    SPLIT_POLICY,
    get_model_config,
    get_model_config_registry,
    list_model_configs,
    validate_model_config_registry,
)
from governance.eligibility import (
    build_category_eligibility_report,
    build_dataset_eligibility_report,
    build_governance_summary,
)
from governance.feature_schema import (
    FEATURE_POLICY_VERSION,
    build_feature_schema,
    estimate_memory_bytes,
    iter_feature_chunks,
    prepare_feature_frame,
    select_governed_features,
)
from governance.leakage import (
    LEAKAGE_POLICY_VERSION,
    LeakageError,
    assert_no_target_leakage,
    build_leakage_report,
    high_cardinality_columns,
    is_identifier_named,
)
from governance.targets import (
    EVIDENCE_CLASSES,
    GOVERNANCE_VERSION,
    TARGET_STATUSES,
    assert_supervised_training_allowed,
    evaluate_target_eligibility,
    get_target_definition,
    get_target_registry,
    normalize_evidence_class,
)

__all__ = [
    "ACTIVATION_POLICY",
    "EVIDENCE_CLASSES",
    "FEATURE_POLICY_VERSION",
    "GOVERNANCE_VERSION",
    "LEAKAGE_POLICY_VERSION",
    "LeakageError",
    "MODEL_CONFIG_REGISTRY_VERSION",
    "PREPROCESSING_CONTRACT",
    "SPLIT_POLICY",
    "TARGET_STATUSES",
    "assert_no_target_leakage",
    "assert_supervised_training_allowed",
    "build_category_eligibility_report",
    "build_dataset_eligibility_report",
    "build_feature_schema",
    "build_governance_summary",
    "build_leakage_report",
    "estimate_memory_bytes",
    "evaluate_target_eligibility",
    "get_model_config",
    "get_model_config_registry",
    "get_target_definition",
    "get_target_registry",
    "high_cardinality_columns",
    "is_identifier_named",
    "iter_feature_chunks",
    "list_model_configs",
    "normalize_evidence_class",
    "prepare_feature_frame",
    "select_governed_features",
    "validate_model_config_registry",
]
