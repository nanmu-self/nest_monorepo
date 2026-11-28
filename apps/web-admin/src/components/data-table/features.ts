import {
  columnFacetingFeature,
  columnFilteringFeature,
  columnVisibilityFeature,
  createFacetedRowModel,
  createFacetedUniqueValues,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  tableFeatures,
} from '@tanstack/react-table';

/**
 * 列表页共用的 TanStack Table v9 能力声明。
 *
 * v9 改成「显式注册 feature」：没注册的 feature，其 API（`getCanSort`、
 * `getFacetedUniqueValues` 等）在类型上根本不存在。这里把 `components/data-table`
 * 与用户列表用到的能力集中注册一次，所有表格组件都复用同一个 `DataTableFeatures`
 * 类型，新增 feature 只改这一处。
 *
 * `columnMeta` 是 v9 的类型槽（phantom，运行时不产生字段）：列定义里的
 * `meta: { className }` 由它获得类型，替代 v8 时代的 `declare module` 合并。
 */
export const dataTableFeatures = tableFeatures({
  columnFacetingFeature,
  columnFilteringFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  // 行模型工厂必须与对应的 feature 同时出现，否则 getFacetedUniqueValues 等会抛错
  filteredRowModel: createFilteredRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  columnMeta: {} as {
    /** 作用于该列表头/单元格的额外类名（宽度、对齐、粘性等） */
    className?: string;
  },
});

export type DataTableFeatures = typeof dataTableFeatures;
