// The cloud the app signs uploads for and loads media from. There are no
// delivery-URL helpers here: every family file is an encrypted raw resource,
// which Cloudinary cannot resize or convert, so an image transformation URL
// for one would only ever be broken (utils/imageThumbnail.js makes the
// thumbnails in the browser instead).
export const CLOUDINARY_CLOUD_NAME = import.meta.env.VITE_CLOUDINARY_CLOUD_NAME
