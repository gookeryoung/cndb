"""工作区模块判定层单测（ADR 0080 I1/I2/I3；ADR 0211 移除 design）."""

from __future__ import annotations

import pytest

from cndb.plugins.workspaces.modules import (
    MODULE_FEATURES,
    legacy_type_to_modules,
    normalize_modules,
    resolve_features,
    workspace_modules_from_meta,
)

ALL = ["tables", "documents"]


class TestNormalizeModules:
    def test_valid_passthrough_normalized_order(self) -> None:
        assert normalize_modules(["documents", "tables"]) == ALL

    def test_dedupe_and_reorder(self) -> None:
        assert normalize_modules(["documents", "tables", "documents"]) == ALL

    def test_empty_rejected(self) -> None:
        with pytest.raises(ValueError, match="不能为空"):
            normalize_modules([])
        with pytest.raises(ValueError, match="不能为空"):
            normalize_modules("tables")

    def test_unknown_rejected(self) -> None:
        """写路径严格：含白名单外的值一律拒绝（ADR 0211 D6）."""
        with pytest.raises(ValueError, match="未知模块"):
            normalize_modules(["tables", "data"])
        with pytest.raises(ValueError, match="未知模块"):
            normalize_modules(["tables", "design"])

    def test_non_string_rejected(self) -> None:
        with pytest.raises(ValueError, match="未知模块"):
            normalize_modules([1, 2])


class TestResolveFeatures:
    def test_all_combinations(self) -> None:
        """全部非空组合的功能矩阵（与旧 workspace_type 矩阵逐项对齐，I3）."""
        expected: dict[tuple[str, ...], dict[str, bool]] = {
            ("tables", "documents"): {
                "tables": True,
                "documents": True,
                "analytics": True,
                "datasource": True,
                "quality": True,
            },
            ("tables",): {
                "tables": True,
                "documents": False,
                "analytics": True,
                "datasource": True,
                "quality": True,
            },
            ("documents",): {
                "tables": False,
                "documents": True,
                "analytics": False,
                "datasource": False,
                "quality": True,
            },
        }
        for modules, matrix in expected.items():
            assert resolve_features(list(modules)) == matrix, modules

    def test_quality_always_enabled(self) -> None:
        """质量检查恒开放（ADR 0080 D4），且不在绑定表中."""
        assert "quality" not in MODULE_FEATURES
        for m in MODULE_FEATURES:
            assert resolve_features([m])["quality"] is True

    def test_design_not_in_feature_matrix(self) -> None:
        """design 已随 ADR 0211 移除：功能矩阵不再有该键."""
        assert "design" not in resolve_features(ALL)
        assert "design" not in MODULE_FEATURES


class TestLegacyTypeToModules:
    def test_three_values(self) -> None:
        assert legacy_type_to_modules("data_doc") == ALL
        assert legacy_type_to_modules("data") == ["tables"]
        assert legacy_type_to_modules("doc") == ["documents"]

    def test_unknown_falls_back_to_all(self) -> None:
        assert legacy_type_to_modules("bogus") == ALL


class TestWorkspaceModulesFromMeta:
    def test_v12_modules_field(self) -> None:
        modules, warning = workspace_modules_from_meta({"modules": ["documents", "tables"]})
        assert modules == ALL
        assert warning is None

    def test_legacy_field_mapped(self) -> None:
        for raw, expected in (("data_doc", ALL), ("data", ["tables"]), ("doc", ["documents"])):
            modules, warning = workspace_modules_from_meta({"workspace_type": raw})
            assert modules == expected
            assert warning is None

    def test_legacy_unknown_falls_back_with_warning(self) -> None:
        modules, warning = workspace_modules_from_meta({"workspace_type": "bogus"})
        assert modules == ALL
        assert warning is not None and "bogus" in warning

    def test_invalid_modules_falls_back_with_warning(self) -> None:
        modules, warning = workspace_modules_from_meta({"modules": []})
        assert modules == ALL
        assert warning is not None and "非法" in warning

    def test_removed_design_dropped_with_warning(self) -> None:
        """旧备份 modules 含 design：丢该项、其余保留并提示（ADR 0211 D6 / C4）."""
        modules, warning = workspace_modules_from_meta({"modules": ["documents", "design"]})
        assert modules == ["documents"]
        assert warning is not None and "design" in warning

    def test_only_design_falls_back_to_all(self) -> None:
        modules, warning = workspace_modules_from_meta({"modules": ["design"]})
        assert modules == ALL
        assert warning is not None and "design" in warning

    def test_no_fields_defaults_all(self) -> None:
        modules, warning = workspace_modules_from_meta({})
        assert modules == ALL
        assert warning is None
