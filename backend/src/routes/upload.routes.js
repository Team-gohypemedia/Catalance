import { Router } from "express";
import multer from "multer";
import {
  uploadImage,
  uploadProfileCover,
  uploadProjectImage,
  uploadServiceMedia,
  createProjectPreview,
  uploadChatFile,
  deleteChatAttachment,
  uploadResume
} from "../controllers/upload.controller.js";
import { requireAuth } from "../middlewares/require-auth.js";
import { optionalAuth } from "../middlewares/optional-auth.js";
import {
  CHAT_UPLOAD_MAX_BYTES,
  CHAT_UPLOAD_TYPES_MESSAGE,
  GUEST_CHAT_UPLOAD_MAX_BYTES,
  createChatUploadGate,
  isAllowedChatUploadType,
} from "../lib/chat-upload-guard.js";

const router = Router();

// Log all upload requests
router.use((req, res, next) => {
  console.log(`[UploadRoute] ${req.method} /upload${req.path} hit`);
  next();
});

// Avatar & general image upload - images only, 25MB limit
const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25MB limit
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only images are allowed"), false);
    }
  },
});

const projectImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024 // 8MB
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only images are allowed"), false);
    }
  }
});

const serviceMediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/") || file.mimetype.startsWith("video/")) {
      cb(null, true);
    } else {
      cb(new Error("Only images and videos are allowed"), false);
    }
  }
});

// Chat file upload - images, PDF, Word, text and ZIP; one file per request.
// Signed-in users: 25MB. Guests (the public AI chat): 10MB, guest-only keys and a per-IP limit
// (lib/chat-upload-guard.js).
const chatFileFilter = (req, file, cb) => {
  if (isAllowedChatUploadType(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(CHAT_UPLOAD_TYPES_MESSAGE), false);
  }
};

const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: CHAT_UPLOAD_MAX_BYTES, files: 1 },
  fileFilter: chatFileFilter,
});

const guestChatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: GUEST_CHAT_UPLOAD_MAX_BYTES, files: 1 },
  fileFilter: chatFileFilter,
});

const chatUploadGate = createChatUploadGate({
  memberUpload: chatUpload.single("file"),
  guestUpload: guestChatUpload.single("file"),
});

// Avatar upload endpoint
router.post("/", requireAuth, avatarUpload.single("file"), uploadImage);

// Project image upload endpoint
router.post(
  "/project-image",
  requireAuth,
  projectImageUpload.single("file"),
  uploadProjectImage
);

router.post(
  "/service-media",
  requireAuth,
  serviceMediaUpload.single("file"),
  uploadServiceMedia
);

// Freelancer profile cover upload endpoint
router.post(
  "/profile-cover",
  requireAuth,
  projectImageUpload.single("file"),
  uploadProfileCover
);

// Auto-fetch project metadata and persist preview image to R2
router.post("/project-preview", requireAuth, createProjectPreview);

// Chat file upload endpoint: signed in as usual; guests (public AI chat) through the guest lane
router.post("/chat", optionalAuth, chatUploadGate, uploadChatFile);

// Delete chat attachment endpoint (the sender, or staff: see canDeleteChatAttachment)
router.delete("/chat/:messageId", requireAuth, deleteChatAttachment);

// Resume upload configuration (PDF, DOC, DOCX) - 5MB limit
const resumeUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only PDF and Word documents are allowed"), false);
    }
  }
});

router.post("/resume", requireAuth, resumeUpload.single("file"), uploadResume);

// Multer error handling middleware
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      const maxMb = Math.round(Number(req.uploadMaxBytes || 25 * 1024 * 1024) / (1024 * 1024));
      return res.status(400).json({
        success: false,
        message: `File size is too large. Maximum allowed size is ${maxMb}MB.`
      });
    }
    return res.status(400).json({
      success: false,
      message: `Upload error: ${err.message}`
    });
  }
  if (err) {
    return res.status(400).json({
      success: false,
      message: err.message || "File upload failed"
    });
  }
  next();
});

export const uploadRouter = router;

