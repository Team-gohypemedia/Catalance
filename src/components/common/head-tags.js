// round 8 (W2): one writer for the head tags, shared by SeoMeta and RouteSeo so no tag is doubled.

// index.html or an older build may carry a tag with "property" where "name" is used, so both are matched.
export const setMeta = (key, content, attribute = "name") => {
  if (!content) return;
  let tag = document.head.querySelector(`meta[name="${key}"], meta[property="${key}"]`);
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, key);
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", content);
};

export const setCanonical = (href) => {
  let tag = document.head.querySelector('link[rel="canonical"]');
  if (!tag) {
    tag = document.createElement("link");
    tag.setAttribute("rel", "canonical");
    document.head.appendChild(tag);
  }
  tag.setAttribute("href", href);
  setMeta("og:url", href, "property");
  setMeta("twitter:url", href);
};

export const setTitleAndDescription = (title, description) => {
  if (title) {
    document.title = title;
    setMeta("title", title);
    setMeta("og:title", title, "property");
    setMeta("twitter:title", title);
  }
  if (description) {
    setMeta("description", description);
    setMeta("og:description", description, "property");
    setMeta("twitter:description", description);
  }
};
