export const jsonError = (message: string, status: number) => Response.json({ error: message }, { status });
export const rwPhone = /^\+?2507\d{8}$/;
export const normalizeRwPhone = (phone: string) => {
  const digits = phone.replace(/[\s()-]/g, "");
  return digits.startsWith("250") ? `+${digits}` : digits.startsWith("07") ? `+250${digits.slice(1)}` : digits;
};
