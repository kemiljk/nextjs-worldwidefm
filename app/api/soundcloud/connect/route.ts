import { approvalLink } from '@/lib/soundcloud-auth';
import { authorizedUploadStaff } from '@/lib/upload-staff-auth';

export async function POST(request: Request) {
  if (!authorizedUploadStaff(request))
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  return Response.json(
    { url: await approvalLink() },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
