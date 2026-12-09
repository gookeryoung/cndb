/** 行号列（序号列）名称判定 —— 表格视图「合成序号列」与导入预览共用.
 *
 * 表格视图最左侧固定渲染一个合成「序号」列（`buildColumns` 的 `__row_index__`）；
 * 文件自带「序号」列时两者会并排出现。导入链路由后端
 * `tables/services/transfer/row_index_column.py` 按「名称 + 值序列」双条件判定并
 * 默认跳过；这里只做**显示层**的名称判定，用于已存在该字段的表让合成列让位。
 *
 * ⚠ 白名单唯一真相源是后端 `ROW_INDEX_NAMES`，本文件是它的副本：
 * 两侧必须逐项一致，`tests/test_import_row_index_column.py` 会解析本文件断言，
 * 只改一侧会让测试变红。
 */

/** 行号列名称白名单（与后端 ROW_INDEX_NAMES 逐项一致，顺序也一致） */
export const ROW_INDEX_NAMES: readonly string[] = ['序号', '行号', '序', '编号', 'no.', 'no', 'number', '#']

/** 列名归一：去空白 / 全角空格 / 末尾冒号，转小写（与后端 normalize_name 同口径） */
export function normalizeRowIndexName(name: string | null | undefined): string {
  return String(name ?? '')
    .replace(/[ \u3000\t]/g, '')
    .replace(/[:：]+$/, '')
    .trim()
    .toLowerCase()
}

/** 字段名是否命中行号列白名单（只看名字，不看值） */
export function isRowIndexFieldName(name: string | null | undefined): boolean {
  return ROW_INDEX_NAMES.includes(normalizeRowIndexName(name))
}
