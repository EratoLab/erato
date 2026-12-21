"""Shared utilities for k3d test scenario management."""

import json
from typing import List

# Valid scenario names
VALID_SCENARIOS = [
    "basic",
    "tight-budget",
    "tight-budget-enforced",
    "assistants",
    "approvals",
    "entra_id",
    "many-models",
    "multi-replica",
    "nginx-auth",
]


def get_scenario_source_file(scenario: str) -> str:
    """Return the config file path for a given scenario.
    
    Args:
        scenario: Name of the scenario (e.g., 'basic', 'tight-budget')
        
    Returns:
        Path to the scenario config file relative to chart root
    """
    return f"config/erato.scenario-{scenario}.toml"


def validate_scenario(scenario: str) -> bool:
    """Validate that scenario name is valid.
    
    Args:
        scenario: Name of the scenario to validate
        
    Returns:
        True if valid, False otherwise
    """
    return scenario in VALID_SCENARIOS


def get_helm_scenario_args(scenario: str) -> List[str]:
    """Return Helm arguments to set the scenario.
    
    Args:
        scenario: Name of the scenario (must be valid)
        
    Returns:
        List of Helm arguments to pass to upgrade/install
        
    Raises:
        ValueError: If scenario is not valid
    """
    if not validate_scenario(scenario):
        raise ValueError(f"Invalid scenario: {scenario}. Valid scenarios: {VALID_SCENARIOS}")
    
    source_file = get_scenario_source_file(scenario)
    args = ["--set", f"testScenarioConfig.sourceFile={source_file}"]
    if scenario == "multi-replica":
        args.extend(
            [
                "--set",
                "erato.backend.replicaCount=2",
                "--set",
                "erato.backend.loadBalancer.enabled=true",
                "--set",
                "erato.backend.loadBalancer.provider=kubernetesingress",
                "--set",
                "erato.backend.resources.requests.cpu=100m",
                "--set",
                "erato.backend.resources.requests.memory=250Mi",
                "--set",
                "erato.backend.resources.limits.cpu=100m",
                "--set",
                "erato.backend.resources.limits.memory=250Mi",
                "--set",
                "mockLlmServer.enabled=true",
            ]
        )
    return args


def scenario_secret_args(scenario: str) -> List[str]:
    """Switch both the scenario data server and the backend secret mount.

    Helm replaces the entire extraConfigFiles list when overriding an entry.
    Keep the initial install and subsequent CI upgrades in sync.
    """
    scenario_k8s_name = scenario.replace("_", "-")
    secret_name = f"erato-local-erato-scenario-{scenario_k8s_name}-secrets"
    extra_config_files = [
        {
            "name": "file-storage",
            "configMapName": "erato-local-erato-file-storage-config",
            "configMapKey": "erato.file-storage.toml"
        },
        {
            "name": "test-scenario",
            "configMapName": "erato-local-erato-test-scenario-config",
            "configMapKey": "erato.scenario.toml"
        },
        {
            "name": "scenario-secrets",
            "secretName": secret_name,
            "secretKey": "erato.scenario.auto.toml"
        },
        {
            "name": "frontend-env",
            "inlineContent": "[frontend.additional_environment]\nFOO_BAR = \"true\""
        }
    ]
    return [
        "--set", f"scenarioSecretsConfig.scenario={scenario}",
        "--set-json", f"erato.backend.extraConfigFiles={json.dumps(extra_config_files)}",
    ]
