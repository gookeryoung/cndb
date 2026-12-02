/** 模板原语测试（ADR 0213 P1）：TemplateSplit / TemplateGroupHeader / TemplateRow 的契约. */

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import TemplateGroupHeader from './TemplateGroupHeader'
import TemplateListBox from './TemplateListBox'
import TemplateRow from './TemplateRow'
import TemplateSplit from './TemplateSplit'

describe('TemplateSplit', () => {
  it('渲染 cn-doc-tpl-split 并承载两栏', () => {
    const { container } = render(
      <TemplateSplit sidebar={<span>左</span>} detail={<span>右</span>} testId="split" />,
    )
    const split = screen.getByTestId('split')
    expect(split).toHaveClass('cn-doc-tpl-split')
    expect(container.querySelectorAll('.cn-doc-tpl-split > div')).toHaveLength(2)
    expect(split).toHaveTextContent('左右')
  })
})

describe('TemplateGroupHeader', () => {
  it('展开态为 aria-expanded=true，点击触发 onToggle', () => {
    const onToggle = vi.fn()
    render(
      <TemplateGroupHeader label="内置" count={3} collapsed={false} onToggle={onToggle} testId="g" />,
    )
    const head = screen.getByTestId('g')
    expect(head).toHaveClass('cn-doc-tpl-group')
    expect(head).toHaveAttribute('aria-expanded', 'true')
    expect(head).toHaveTextContent('内置')
    expect(head).toHaveTextContent('3')
    fireEvent.click(head)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('折叠态为 aria-expanded=false', () => {
    render(<TemplateGroupHeader label="自定义" count={0} collapsed onToggle={() => {}} testId="g2" />)
    expect(screen.getByTestId('g2')).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('TemplateRow', () => {
  it('沿用行态 class 与 testId，标题用 strong 表选中', () => {
    const { container } = render(
      <TemplateRow active title="流程图" tags={<span>内置</span>} description="3 个元素" testId="row" onClick={() => {}} />,
    )
    const row = screen.getByTestId('row')
    expect(row).toHaveClass('cn-qc-row', 'cn-qc-row--selectable', 'cn-qc-row--active')
    expect(container.querySelector('.cn-doc-tpl-row-title')).not.toBeNull()
    expect(row).toHaveTextContent('内置')
    expect(row).toHaveTextContent('3 个元素')
  })

  it('未选中不带 --active 且不输出 strong', () => {
    const { container } = render(<TemplateRow title="空白" testId="row2" onClick={() => {}} />)
    expect(screen.getByTestId('row2')).not.toHaveClass('cn-qc-row--active')
    expect(container.querySelector('.cn-doc-tpl-row-title strong')).toBeNull()
  })

  it('拖拽属性与 dataAttrs 透传到行', () => {
    const onDragStart = vi.fn()
    render(
      <TemplateRow
        title="自定义"
        testId="row3"
        draggable
        className="cn-qc-row--draggable"
        dataAttrs={{ 'data-drag-over': 'true' }}
        onDragStart={onDragStart}
        onClick={() => {}}
      />,
    )
    const row = screen.getByTestId('row3')
    expect(row).toHaveAttribute('draggable', 'true')
    expect(row).toHaveClass('cn-qc-row--draggable')
    expect(row).toHaveAttribute('data-drag-over', 'true')
    fireEvent.dragStart(row)
    expect(onDragStart).toHaveBeenCalledTimes(1)
  })

  it('prefix 渲染在内容之前', () => {
    const { container } = render(
      <TemplateRow title="带抓手" testId="row4" prefix={<span data-testid="handle" />} onClick={() => {}} />,
    )
    const row = screen.getByTestId('row4')
    expect(container.querySelector('[data-testid="handle"]')).not.toBeNull()
    expect(row.firstElementChild).toBe(screen.getByTestId('handle'))
  })
})

describe('TemplateListBox', () => {
  it('toolbar 槽渲染在清单之前', () => {
    render(
      <TemplateListBox
        icon={null}
        count={2}
        testId="lb"
        toolbar={<input data-testid="search" />}
        empty={<span>空</span>}
      >
        <span>行</span>
      </TemplateListBox>,
    )
    const box = screen.getByTestId('lb')
    const toolbar = box.querySelector('.cn-doc-tpl-toolbar')
    expect(toolbar).not.toBeNull()
    expect(toolbar).toContainElement(screen.getByTestId('search'))
    expect(screen.getByText('行')).toBeInTheDocument()
  })

  it('无 toolbar 时不渲染槽位容器', () => {
    render(
      <TemplateListBox icon={null} count={1} testId="lb2">
        <span>行</span>
      </TemplateListBox>,
    )
    expect(screen.getByTestId('lb2').querySelector('.cn-doc-tpl-toolbar')).toBeNull()
  })

  it('count 为 0 且有 empty 时渲染空态', () => {
    render(
      <TemplateListBox icon={null} count={0} testId="lb3" empty={<span>空库</span>}>
        <span>不该出现</span>
      </TemplateListBox>,
    )
    expect(screen.getByText('空库')).toBeInTheDocument()
    expect(screen.queryByText('不该出现')).toBeNull()
  })
})
