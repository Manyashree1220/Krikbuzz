import { PublicRole } from '../../shared/types';

export interface PublicUserDTO {
  id: string;
  name: string;
  email: string;
  role: PublicRole;
}

export interface AuthResponseDTO {
  token: string;
  user: PublicUserDTO;
}
