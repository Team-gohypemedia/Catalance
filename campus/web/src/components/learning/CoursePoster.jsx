import { useState } from "react";
import { cn } from "@/lib/utils";
import { COURSE_PHOTOS, photoSrc, photoSrcSet } from "@/components/marketing/photos";
import { courseVisual } from "./course-visuals";

/**
 * Course thumbnail: a real photo for the course's Catalance service (COURSE_PHOTOS, free Unsplash License,
 * credited on About). Plain and photographic like Udemy/upGrad thumbnails: no gradients, textures or big type.
 * Courses without a serviceKey get a close photo by keyword or group; a flat colour tile with the service icon
 * is the last fallback (no match, or the image fails to load).
 *
 * <CoursePoster course={course} size="card|hero|thumb" badge={node} />
 *   card  — 16:9 course-card image (default)
 *   hero  — larger 16:9 image for the course page
 *   thumb — small square (cart lines, rows)
 * `badge` shows a status label top-left (e.g. "Enrolled"); `children` render on top.
 */
/** serviceKey photo first, then a close match from the title/skill/track, then the course group's default photo. */
const KEYWORD_PHOTO = [
  [/react|web|website|html|frontend|wordpress|shopify/, "website_uiux"],
  [/figma|\bui\b|\bux\b|design|canva|graphic|logo|brand/, "creative_design"],
  [/flutter|android|ios|mobile app|app dev/, "app_development"],
  [/seo|search/, "seo"],
  [/ads|advertis|performance/, "paid_advertising_performance"],
  [/social|instagram|marketing|launchpad/, "social_media_marketing_organic"],
  [/video|reel|edit/, "video_services"],
  [/writ|content|copy|translat/, "writing_content"],
  [/excel|data|analytic|tally|account|gst/, "crm_erp_integrated_solutions"],
  [/\bai\b|automation|chatbot|prompt/, "ai_automation"],
  [/3d|blender/, "modeling_3d"],
  [/support|customer/, "customer_support"],
  [/python|software|backend|node|\bapi\b/, "software_development"],
];
const GROUP_PHOTO = { marketing: "social_media_marketing_organic", creative: "creative_design", tech: "software_development", ai: "ai_automation" };

export function photoForCourse(course, groupId) {
  if (!course) return null;
  if (COURSE_PHOTOS[course.serviceKey]) return COURSE_PHOTOS[course.serviceKey];
  const text = `${course.title || ""} ${course.skill?.name || ""} ${course.track?.slug || ""} ${course.track?.title || ""}`.toLowerCase();
  const hit = KEYWORD_PHOTO.find(([re]) => re.test(text));
  return COURSE_PHOTOS[hit?.[1] || GROUP_PHOTO[groupId]] || null;
}

export function CoursePoster({ course, size = "card", className, children, badge }) {
  const { theme, icon: Icon, short, groupId } = courseVisual(course);
  const photo = photoForCourse(course, groupId);
  const [failed, setFailed] = useState(false);
  const showPhoto = photo && !failed;
  const thumb = size === "thumb";
  const widths = thumb ? [96, 160] : size === "hero" ? [640, 960, 1280] : [400, 640, 800];
  const sizes = thumb ? "64px" : size === "hero" ? "(min-width: 1280px) 400px, 100vw" : "(min-width: 1536px) 22vw, (min-width: 1024px) 30vw, (min-width: 640px) 48vw, 92vw";

  return (
    <div
      className={cn(
        "relative isolate shrink-0 overflow-hidden",
        thumb ? "rounded-xl" : "aspect-[16/9]",
        size === "hero" && "rounded-2xl",
        className,
      )}
      style={{ backgroundColor: showPhoto ? photo.color : theme.tint }}
    >
      {showPhoto ? (
        <img
          src={photoSrc(photo, thumb ? 160 : 800, thumb ? { height: 160 } : { height: 450 })}
          srcSet={photoSrcSet(photo, widths, thumb ? { height: 160 } : undefined)}
          sizes={sizes}
          alt={thumb ? "" : photo.alt}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 -z-10 size-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="absolute inset-0 -z-10 flex items-center justify-center" aria-hidden="true" title={short}>
          <Icon className={thumb ? "size-1/2 max-h-7 max-w-7" : "size-12"} style={{ color: theme.ink }} strokeWidth={1.6} />
        </div>
      )}
      {badge && !thumb ? <div className="absolute top-3 left-3">{badge}</div> : null}
      {children}
    </div>
  );
}
