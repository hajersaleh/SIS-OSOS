import 'dotenv/config';
const { signAccessToken } = await import('./src/shared/auth/jwt.js');
const { query } = await import('./src/infra/db.js');

const user = (await query(`SELECT UserId, Username, UserType FROM dbo.AppUser WHERE UserId=3`)).recordset[0];
const roles = (await query(`SELECT r.RoleCode FROM dbo.UserRole ur JOIN dbo.Role r ON r.RoleId=ur.RoleId WHERE ur.UserId=3`)).recordset.map(r=>r.RoleCode);

const token = signAccessToken({
  sub: user.UserId,
  username: user.Username,
  userType: user.UserType,
  roles,
  campusScope: null,
  forcePasswordChange: false,
});
console.log(token);
process.exit(0);
