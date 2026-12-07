import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn } from 'typeorm';

/**
 * CourseShell: a Collection with primaryCategory "Shell" in the Pratham platform.
 */
@Entity({ name: 'CourseShell' })
export class CourseShell {
  @PrimaryColumn({ name: 'identifier', type: 'varchar', length: 255 })
  identifier: string;

  @Column({ name: 'name', type: 'text', nullable: true })
  name?: string;

  @Column({ name: 'program', type: 'text', nullable: true })
  program?: string;

  @Column({ name: 'channel', type: 'varchar', length: 255, nullable: true })
  channel?: string;

  @Column({ name: 'status', type: 'varchar', length: 100, nullable: true })
  status?: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  created_at: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp', default: () => 'CURRENT_TIMESTAMP' })
  updated_at: Date;
}
