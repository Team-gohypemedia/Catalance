// Contact-detail masking for the project chat. The code lives in src/shared/lib/contact-mask.js so the
// website can match its own just-sent message with the hidden copy the server sends back; this file is
// the backend's import path for it.
export {
  CONTACT_HIDDEN_NOTICE,
  CONTACT_HIDDEN_STAFF_MARK,
  CONTACT_MASK,
  hasContactDetails,
  isSameSentText,
  maskContactDetails,
} from "../../../src/shared/lib/contact-mask.js";
