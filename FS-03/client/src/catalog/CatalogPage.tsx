import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { catalog, type CatalogParams } from "../api/endpoints";
import type { CourseCard } from "../api/types";
import { Badge, Button, Card, EmptyState, ErrorState, Input, PageSpinner, Select } from "../components/ui";
import { formatPrice, levelLabel } from "../lib/format";

const PAGE_SIZE = 12;

/** Filters live in the URL so a filtered catalog can be shared and the back button works. */
export function CatalogPage() {
  const [params, setParams] = useSearchParams();
  const filters: CatalogParams = {
    search: params.get("search") ?? "",
    category: params.get("category") ?? "",
    level: params.get("level") ?? "",
    free: params.get("free") ?? "",
    sort: params.get("sort") ?? "newest",
    page: Number(params.get("page") ?? "1") || 1,
  };

  const [searchText, setSearchText] = useState(filters.search ?? "");
  // Follow the URL when it changes from outside the box (back button, "Clear filters").
  useEffect(() => {
    setSearchText((current) => (current.trim() === filters.search ? current : (filters.search ?? "")));
  }, [filters.search]);

  function update(changes: Partial<Record<keyof CatalogParams, string>>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    // Any filter change starts again from the first page.
    if (!("page" in changes)) next.delete("page");
    setParams(next);
  }

  // Debounce typing in the search box.
  useEffect(() => {
    if (searchText.trim() === filters.search) return;
    const t = setTimeout(() => update({ search: searchText.trim() }), 300);
    return () => clearTimeout(t);
  }, [searchText]); // only the typed text should restart the debounce

  const categories = useQuery({ queryKey: ["categories"], queryFn: catalog.categories });
  const courses = useQuery({
    queryKey: ["catalog", filters],
    queryFn: () => catalog.search(filters),
    placeholderData: keepPreviousData,
  });

  const totalPages = courses.data ? Math.max(1, Math.ceil(courses.data.total / PAGE_SIZE)) : 1;
  const hasFilters = Boolean(filters.search || filters.category || filters.level || filters.free);

  return (
    <div>
      <h1 className="mb-1 text-2xl font-semibold">Course catalog</h1>
      <p className="mb-6 text-slate-600">Browse published courses from our instructors.</p>

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className="lg:col-span-2">
          <span className="sr-only">Search courses</span>
          <Input type="search" placeholder="Search courses…" value={searchText} onChange={(e) => setSearchText(e.target.value)} />
        </label>
        <label>
          <span className="sr-only">Category</span>
          <Select value={filters.category} onChange={(e) => update({ category: e.target.value })} disabled={categories.isPending}>
            <option value="">All categories</option>
            {categories.data?.map((c) => (
              <option key={c.category} value={c.category}>
                {c.category} ({c.courses})
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className="sr-only">Level</span>
          <Select value={filters.level} onChange={(e) => update({ level: e.target.value })}>
            <option value="">All levels</option>
            {Object.entries(levelLabel).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span className="sr-only">Price</span>
          <Select value={filters.free} onChange={(e) => update({ free: e.target.value })}>
            <option value="">Any price</option>
            <option value="true">Free</option>
            <option value="false">Paid</option>
          </Select>
        </label>
        <label>
          <span className="sr-only">Sort by</span>
          <Select value={filters.sort} onChange={(e) => update({ sort: e.target.value === "newest" ? "" : e.target.value })}>
            <option value="newest">Newest</option>
            <option value="title">Title</option>
            <option value="price_asc">Price ↑</option>
            <option value="price_desc">Price ↓</option>
          </Select>
        </label>
      </div>
      {categories.isError && <p className="mb-4 text-sm text-red-700">Categories could not be loaded.</p>}

      {courses.isPending ? (
        <PageSpinner />
      ) : courses.isError ? (
        <ErrorState error={courses.error} onRetry={() => courses.refetch()} />
      ) : courses.data.data.length === 0 ? (
        <EmptyState title={hasFilters ? "No courses match these filters" : "No courses published yet"}>
          {hasFilters && (
            <Button variant="secondary" onClick={() => setParams(new URLSearchParams())}>
              Clear filters
            </Button>
          )}
        </EmptyState>
      ) : (
        <>
          <p className="mb-3 text-sm text-slate-600" aria-live="polite">
            {courses.data.total} course{courses.data.total === 1 ? "" : "s"}
            {courses.isFetching && " · updating…"}
          </p>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {courses.data.data.map((c) => (
              <li key={c.id}>
                <CourseCardView course={c} />
              </li>
            ))}
          </ul>
          {totalPages > 1 && (
            <nav aria-label="Pagination" className="mt-6 flex items-center justify-center gap-3">
              <Button variant="secondary" disabled={filters.page! <= 1} onClick={() => update({ page: String(filters.page! - 1) })}>
                Previous
              </Button>
              <span className="text-sm text-slate-600">
                Page {filters.page} of {totalPages}
              </span>
              <Button variant="secondary" disabled={filters.page! >= totalPages} onClick={() => update({ page: String(filters.page! + 1) })}>
                Next
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}

function CourseCardView({ course }: { course: CourseCard }) {
  return (
    <Link to={`/courses/${course.slug}`} className="block h-full rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500">
      <Card className="flex h-full flex-col transition-shadow hover:shadow-md">
        <div className="mb-2 flex flex-wrap gap-2">
          <Badge className="bg-indigo-50 text-indigo-700">{course.category}</Badge>
          <Badge>{levelLabel[course.level]}</Badge>
        </div>
        <h2 className="font-semibold text-slate-900">{course.title}</h2>
        {course.subtitle && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{course.subtitle}</p>}
        <div className="mt-auto flex items-center justify-between pt-4 text-sm">
          <span className="text-slate-600">{course.instructor.name}</span>
          <span className="font-semibold text-slate-900">{formatPrice(course.priceCents, course.currency)}</span>
        </div>
      </Card>
    </Link>
  );
}
