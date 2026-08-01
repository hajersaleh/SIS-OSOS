/** Responsive flex-wrap container for list-page filter controls. */
export default function FilterBar({ children }) {
  return (
    <div className="d-flex flex-wrap align-items-center gap-2 mb-3 p-2 bg-body-tertiary rounded-3 border">
      {children}
    </div>
  );
}
