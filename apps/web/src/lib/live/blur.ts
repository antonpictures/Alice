// Background blur is currently disabled: the matte runs on the frames sent to
// the model, not on the user's own camera preview, and it was not doing what the
// control promised. Keep the pipeline intact behind this flag so it can return
// without another UI change.
export const BACKGROUND_BLUR_ENABLED = false;
