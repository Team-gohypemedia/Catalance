import PropTypes from "prop-types";
import Info from "lucide-react/dist/esm/icons/info";
import ManagerWorkspaceHeader from "@/components/features/project-manager/ManagerWorkspaceHeader";

// help: an optional short "What this page is for" line under the subtitle.
export const PmShell = ({ title = "Management", subtitle, help, actions, children, hideHeader, className }) => {
  return (
    <div className={`min-h-screen bg-background text-foreground ${className || ""}`}>
      <ManagerWorkspaceHeader />
      <main className="mx-auto w-full max-w-[1536px] xl:w-[94%] min-w-0 space-y-8 px-4 sm:px-6 lg:px-8 py-6 pb-16">
        {!hideHeader && (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between pt-2">
            <div className="min-w-0">
              <h1 className="text-[1.5rem] sm:text-[1.75rem] lg:text-[2rem] font-semibold leading-tight tracking-[-0.02em] text-foreground">
                {title}
              </h1>
              {subtitle ? (
                <p className="mt-1.5 text-sm sm:text-base text-muted-foreground max-w-3xl leading-relaxed">
                  {subtitle}
                </p>
              ) : null}
              {help ? (
                <p className="mt-2 flex max-w-3xl items-start gap-2 text-sm leading-relaxed text-muted-foreground">
                  <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>{help}</span>
                </p>
              ) : null}
            </div>
            {actions ? <div className="flex flex-wrap items-center gap-3 shrink-0">{actions}</div> : null}
          </div>
        )}
        {children}
      </main>
    </div>
  );
};

PmShell.propTypes = {
  title: PropTypes.string,
  subtitle: PropTypes.string,
  help: PropTypes.node,
  actions: PropTypes.node,
  children: PropTypes.node.isRequired,
  hideHeader: PropTypes.bool,
  className: PropTypes.string,
};
