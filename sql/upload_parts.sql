-- Where the pieces of a big GIF wait until they're joined (lib/uploadParts.js).
-- Already created in production (2027-01-01). A new environment needs this before
-- GIFs over 4 MB work there; everything else works without it.
--
-- PRIVATE: nothing in here has been safety-checked. Only the service role reads or
-- writes it. Each piece is at most 4 MB and is deleted as soon as it's used;
-- pieces of an upload that was never finished go the next time that account sends
-- a big GIF.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('upload-parts', 'upload-parts', false, 4194304, ARRAY['application/octet-stream'])
ON CONFLICT (id) DO NOTHING;
