import { ArrowLeft, Home } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { Button } from "@/components/ui/button";

/** Rendered outside PublicLayout, so it brings its own minimal chrome. */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="container-campus flex h-20 items-center">
        <Logo />
      </header>
      <main className="container-campus flex flex-1 flex-col items-center justify-center pt-8 pb-24 text-center">
        <p className="text-sm font-semibold text-primary">Error 404</p>
        <h1 className="font-display mt-3 text-3xl leading-tight font-bold tracking-tight text-balance sm:text-5xl">We can't find that page</h1>
        <p className="mx-auto mt-4 max-w-md text-base text-balance text-muted sm:text-lg">The link may be old or the page may have moved. Try the home page or browse the courses.</p>
        <div className="mt-8 flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <Button to="/" size="lg" leftIcon={Home}>
            Back to home
          </Button>
          <Button to="/tracks" size="lg" variant="outline" leftIcon={ArrowLeft}>
            Browse courses
          </Button>
        </div>
      </main>
    </div>
  );
}
