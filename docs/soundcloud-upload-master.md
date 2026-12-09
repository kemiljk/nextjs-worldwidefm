# SoundCloud in Upload Master

The station's SoundCloud app uses `https://www.worldwidefm.net/api/soundcloud/callback`. Production needs `SOUNDCLOUD_CLIENT_ID`, `SOUNDCLOUD_CLIENT_SECRET`, `SOUNDCLOUD_REDIRECT_URI`, and a dedicated private Vercel Blob store connected with prefix `SOUNDCLOUD` (`SOUNDCLOUD_READ_WRITE_TOKEN`). Upload Master continues to use the public audio store, `GOOGLE_DRIVE_BLOB_HOST`, and its staff access key in `GOOGLE_DRIVE_STAFF_SECRET`.

Run `bun scripts/setup-soundcloud-releases.ts` with the station's Cosmic credentials. Set `SOUNDCLOUD_UPLOAD_ENABLED=true` and deploy. The form adds SoundCloud once the account is connected. To issue a 15-minute approval link, run `bun scripts/connect-soundcloud.ts` with the production redirect URI and staff key. Give the link to the worldwide-fm account owner. Issuing another link replaces the previous invitation.

The private store holds the invitation, rotating station credentials, and an upload receipt per episode. A reservation marked `uploading` means the request may already have reached SoundCloud. Check the station account before removing an interrupted reservation. A completed receipt contains the track ID and release time so an operator can recover a failed Cosmic write.

For a scheduled show, Cosmic stores the track ID and UTC release time in a draft SoundCloud Release record keyed by episode ID. The ten-minute Mixcloud archive job also makes due SoundCloud tracks public and clears their release time. Uploads after broadcast are public immediately.
