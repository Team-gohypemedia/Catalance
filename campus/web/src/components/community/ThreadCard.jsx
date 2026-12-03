import { Link } from "react-router-dom";
import { Check, MessageCircle } from "lucide-react";
import { Avatar } from "@/components/ui/overlays";
import { cn, timeAgo } from "@/lib/utils";
import { RoleTag } from "./AuthorLine";
import { VoteButton } from "./VoteButton";
import { trackById } from "./constants";

const excerpt = (md = "") =>
  md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[#>*_`|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);

/** Subtle green "Solved" badge. */
export function SolvedBadge({ className }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success", className)}>
      <Check className="size-3" strokeWidth={2.5} /> Solved
    </span>
  );
}

/** One doubt in the community list, as a standalone card. */
export function ThreadCard({ thread, onTagClick }) {
  const track = trackById(thread.trackId);
  const a = thread.author;
  const unanswered = !thread.solved && thread.repliesCount === 0;
  return (
    <article className="transition-colors hover:border-line-strong group relative flex gap-3 rounded-2xl border border-line bg-surface p-4 sm:gap-4 sm:p-5">
      <div className="relative z-10 pt-0.5">
        <VoteButton path={`/api/threads/${thread.id}/upvote`} upvotes={thread.upvotes} hasUpvoted={thread.hasUpvoted} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {thread.solved && <SolvedBadge />}
          {unanswered && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">Needs an answer</span>}
          {track && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg/80">
              <span className="size-1.5 rounded-full" style={{ background: track.color }} aria-hidden="true" />
              {track.title}
            </span>
          )}
        </div>
        <h3 className="mt-2 font-display text-[15px] leading-snug font-bold tracking-tight text-fg sm:text-base">
          <Link to={`/app/community/${thread.id}`} className="after:absolute after:inset-0 after:rounded-2xl group-hover:text-primary focus-visible:outline-none">
            {thread.title}
          </Link>
        </h3>
        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted">{excerpt(thread.body)}</p>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-subtle">
          {a && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Avatar name={a.name} src={a.avatarUrl} size="xs" />
              <span className="truncate font-medium text-fg/80">{a.name}</span>
              <RoleTag role={a.role} />
            </span>
          )}
          <span>{timeAgo(thread.createdAt)}</span>
          <span className={cn("inline-flex items-center gap-1 font-medium tabular-nums", thread.repliesCount ? "text-muted" : "text-subtle")}>
            <MessageCircle className="size-3.5" aria-hidden="true" /> {thread.repliesCount} {thread.repliesCount === 1 ? "reply" : "replies"}
          </span>
          {thread.tags?.length > 0 && (
            <span className="relative z-10 flex flex-wrap gap-1">
              {thread.tags.slice(0, 3).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onTagClick?.(t)}
                  className="cursor-pointer rounded-md bg-violet-soft px-1.5 py-0.5 font-medium text-violet hover:brightness-95"
                >
                  #{t}
                </button>
              ))}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
