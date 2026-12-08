"""生成最小可解析的 VSDX 样例（ADR 0238 实测用）.

为什么需要它：本仓没有任何 `.vsdx` 资产，而 Visio 是闭源商业格式，不能靠
「下载一份真文件」入库（体积 / 许可 / 无法复现）。这里用 Python 手工拼一个
**结构合法**的 OPC 包 —— VSDX 本质是 ZIP，LibreOffice 的 vsd 导入器按
OPC 部件名 + 关系图解析，不依赖 Visio 私有二进制。

生成两页，每页放矩形 + 文字，用于验证：
  · 导入白名单认得 `.vsdx`；
  · pdf-worker 用 `.vsdx` 后缀调 LibreOffice；
  · 转出的 PDF 页数 == Visio 页数（ADR 0238 C6 / D5）；
  · 前端放映能翻页。

用法::

    uv run python scripts/make_vsdx_sample.py examples/datasets/工作区-协作演练/documents/架构设计

产物：`网络拓扑图.vsdx`（约 3 KB，两页）。

注意：这是**测试夹具**，不是 Visio 的完整输出。复杂形状（模具 / 连接点公式 /
主题）一律没有 —— 目的只是让转换链路跑通，不追求渲染保真度。
"""

from __future__ import annotations

import sys
import zipfile
from pathlib import Path

# ── OPC 部件 ────────────────────────────────────────────────────────
# 命名空间用 Visio 2013+（vsdx）官方 URI，LibreOffice 的导入器按它识别。

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/>
  <Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/>
  <Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/>
  <Override PartName="/visio/pages/page2.xml" ContentType="application/vnd.ms-visio.page+xml"/>
  <Override PartName="/visio/windows.xml" ContentType="application/vnd.ms-visio.windows+xml"/>
</Types>"""

ROOT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/document" Target="visio/document.xml"/>
</Relationships>"""

DOCUMENT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/pages" Target="pages/pages.xml"/>
  <Relationship Id="rId2" Type="http://schemas.microsoft.com/visio/2010/relationships/windows" Target="windows.xml"/>
</Relationships>"""

# 文档主体：Masters / Styles 留空是合法的，LibreOffice 会自建默认样式
DOCUMENT = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<VisioDocument xmlns="http://schemas.microsoft.com/office/visio/2012/main"
               xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
               xml:space="preserve">
  <DocumentSettings TopPage="0" DefaultTextStyle="0" DefaultLineStyle="0" DefaultFillStyle="0"/>
  <Colors/>
  <FaceNames/>
  <StyleSheets/>
  <DocumentSheet NameU="TheDoc" IsCustomNameU="1" Name="TheDoc" IsCustomName="1">
    <PageProps>
      <PageWidth Unit="IN">11</PageWidth>
      <PageHeight Unit="IN">8.5</PageHeight>
      <ShdwOffsetX Unit="IN">0.125</ShdwOffsetX>
      <ShdwOffsetY Unit="IN">-0.125</ShdwOffsetY>
      <PageScale Unit="IN">1</PageScale>
      <DrawingScale Unit="IN">1</DrawingScale>
      <DrawingSizeType>0</DrawingSizeType>
      <DrawingScaleType>0</DrawingScaleType>
      <InhibitSnap>0</InhibitSnap>
      <PageLockReplace>0</PageLockReplace>
      <PageLockDuplicate>0</PageLockDuplicate>
    </PageProps>
  </DocumentSheet>
</VisioDocument>"""

# 页清单：两页，与 page1.xml / page2.xml 一一对应
PAGES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Pages xmlns="http://schemas.microsoft.com/office/visio/2012/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xml:space="preserve">
  <Page ID="0" NameU="网络拓扑" IsCustomNameU="1" Name="网络拓扑" IsCustomName="1" ViewScale="-1" ViewCenterX="5.5" ViewCenterY="4.25">
    <PageSheet LineStyle="0" FillStyle="0" TextStyle="0">
      <PageProps>
        <PageWidth Unit="IN">11</PageWidth>
        <PageHeight Unit="IN">8.5</PageHeight>
      </PageProps>
    </PageSheet>
    <Rel r:id="rId1"/>
  </Page>
  <Page ID="1" NameU="部署视图" IsCustomNameU="1" Name="部署视图" IsCustomName="1" ViewScale="-1" ViewCenterX="5.5" ViewCenterY="4.25">
    <PageSheet LineStyle="0" FillStyle="0" TextStyle="0">
      <PageProps>
        <PageWidth Unit="IN">11</PageWidth>
        <PageHeight Unit="IN">8.5</PageHeight>
      </PageProps>
    </PageSheet>
    <Rel r:id="rId2"/>
  </Page>
</Pages>"""

PAGES_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/page" Target="page1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.microsoft.com/visio/2010/relationships/page" Target="page2.xml"/>
</Relationships>"""

WINDOWS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Windows xmlns="http://schemas.microsoft.com/office/visio/2012/main"
         xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
         xml:space="preserve" ClientWidth="1600" ClientHeight="900">
  <Window ID="0" WindowType="Drawing" WindowState="1073741824" WindowLeft="0" WindowTop="0"
          WindowWidth="1600" WindowHeight="900" ContainerType="Page" Page="0" ViewScale="-1"
          ViewCenterX="5.5" ViewCenterY="4.25">
    <ShowRulers>1</ShowRulers>
    <ShowGrid>1</ShowGrid>
    <ShowPageBreaks>1</ShowPageBreaks>
    <ShowGuides>1</ShowGuides>
    <ShowConnectionPoints>1</ShowConnectionPoints>
    <GlueSettings>9</GlueSettings>
    <SnapSettings>65847</SnapSettings>
    <SnapExtensions>34</SnapExtensions>
    <DynamicGridEnabled>1</DynamicGridEnabled>
    <TabSplitterPos>0.5</TabSplitterPos>
  </Window>
</Windows>"""


def _shape_xml(shape_id: int, x: float, y: float, w: float, h: float, text: str, fill: str) -> str:
    """一个带文字的矩形形状（Visio 的 Shape 元素，坐标单位英寸）."""
    return f"""    <Shape ID="{shape_id}" NameU="矩形.{shape_id}" IsCustomNameU="1" Type="Shape" LineStyle="0" FillStyle="0" TextStyle="0">
      <Cell N="PinX" V="{x + w / 2}"/>
      <Cell N="PinY" V="{y + h / 2}"/>
      <Cell N="Width" V="{w}"/>
      <Cell N="Height" V="{h}"/>
      <Cell N="LocPinX" V="{w / 2}"/>
      <Cell N="LocPinY" V="{h / 2}"/>
      <Cell N="Angle" V="0"/>
      <Cell N="FlipX" V="0"/>
      <Cell N="FlipY" V="0"/>
      <Cell N="ResizeMode" V="0"/>
      <Cell N="FillForegnd" V="{fill}"/>
      <Cell N="FillBkgnd" V="{fill}"/>
      <Cell N="FillPattern" V="1"/>
      <Cell N="LinePattern" V="1"/>
      <Cell N="LineWeight" V="0.01041666666666667"/>
      <Cell N="LineColor" V="0"/>
      <Cell N="LineCap" V="0"/>
      <Cell N="BeginArrow" V="0"/>
      <Cell N="EndArrow" V="0"/>
      <Cell N="Rounding" V="0.05"/>
      <Section N="Geometry" IX="0">
        <Cell N="NoFill" V="0"/>
        <Cell N="NoLine" V="0"/>
        <Cell N="NoShow" V="0"/>
        <Cell N="NoSnap" V="0"/>
        <Row T="MoveTo" IX="1"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row>
        <Row T="LineTo" IX="2"><Cell N="X" V="{w}"/><Cell N="Y" V="0"/></Row>
        <Row T="LineTo" IX="3"><Cell N="X" V="{w}"/><Cell N="Y" V="{h}"/></Row>
        <Row T="LineTo" IX="4"><Cell N="X" V="0"/><Cell N="Y" V="{h}"/></Row>
        <Row T="LineTo" IX="5"><Cell N="X" V="0"/><Cell N="Y" V="0"/></Row>
      </Section>
      <Text>{text}</Text>
    </Shape>"""


def _page_xml(shapes: list[str]) -> str:
    body = "\n".join(shapes)
    return f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<PageContents xmlns="http://schemas.microsoft.com/office/visio/2012/main"
              xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
              xml:space="preserve">
  <Shapes>
{body}
  </Shapes>
</PageContents>"""


PAGE1 = _page_xml(
    [
        _shape_xml(1, 1.0, 6.0, 2.0, 0.8, "接入交换机", "#DAE8FC"),
        _shape_xml(2, 4.5, 6.0, 2.0, 0.8, "核心交换机", "#D5E8D4"),
        _shape_xml(3, 8.0, 6.0, 2.0, 0.8, "边界防火墙", "#F8CECC"),
        _shape_xml(4, 4.5, 3.5, 2.0, 0.8, "应用服务器", "#FFF2CC"),
    ]
)

PAGE2 = _page_xml(
    [
        _shape_xml(5, 1.0, 5.5, 2.4, 0.8, "生产环境 · 华东 1", "#DAE8FC"),
        _shape_xml(6, 4.4, 5.5, 2.4, 0.8, "生产环境 · 华东 2", "#DAE8FC"),
        _shape_xml(7, 7.8, 5.5, 2.4, 0.8, "灾备环境", "#F8CECC"),
    ]
)


PARTS: dict[str, str] = {
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": ROOT_RELS,
    "visio/document.xml": DOCUMENT,
    "visio/_rels/document.xml.rels": DOCUMENT_RELS,
    "visio/pages/pages.xml": PAGES,
    "visio/pages/_rels/pages.xml.rels": PAGES_RELS,
    "visio/pages/page1.xml": PAGE1,
    "visio/pages/page2.xml": PAGE2,
    "visio/windows.xml": WINDOWS,
}


def build(target: Path) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        # [Content_Types].xml 必须是包内第一个条目（OPC 规范要求）
        for name, text in PARTS.items():
            archive.writestr(name, text)
    return target


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__)
        return 2
    out_dir = Path(argv[0])
    path = build(out_dir / "网络拓扑图.vsdx")
    print(f"[make-vsdx] 已生成 {path}（{path.stat().st_size} 字节，2 页）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
