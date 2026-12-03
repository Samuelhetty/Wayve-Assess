import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { unauthorized } from '../common/errors';
import { DatabaseService } from '../database/database.service';
import { hashPassword, verifyPassword } from './password';

@Injectable()
export class AuthService {
  // Verified against when the email is unknown, so both cases take equally long.
  private readonly dummyHash = hashPassword('unknown-user');

  constructor(
    private readonly db: DatabaseService,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    const { rows } = await this.db.pool.query<{ id: string; name: string; email: string; password_hash: string }>(
      `SELECT u.id, u.name, u.email, c.password_hash
         FROM users u JOIN user_credentials c ON c.user_id = u.id
        WHERE lower(u.email) = lower($1)`,
      [email],
    );
    const user = rows[0];
    const valid = await verifyPassword(password, user?.password_hash ?? (await this.dummyHash));
    if (!user || !valid) throw unauthorized('Invalid email or password');

    return {
      success: true,
      accessToken: await this.jwt.signAsync({ sub: user.id }),
      user: { id: user.id, name: user.name, email: user.email },
    };
  }
}
