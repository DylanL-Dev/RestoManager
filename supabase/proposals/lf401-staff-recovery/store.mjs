// The connection must have only lf401_recovery_backend privileges.
export function recoveryStore(sql) {
  function spend(tx, key, limit, seconds) {
    return tx`insert into lf401_private.budgets as b(key, expires, used)
      values (${key}, clock_timestamp()+make_interval(secs=>${seconds}), 1)
      on conflict (key) do update set
        expires=case when b.expires<=clock_timestamp() then excluded.expires else b.expires end,
        used=case when b.expires<=clock_timestamp() then 1 else b.used+1 end
      where b.expires<=clock_timestamp() or b.used<${limit} returning used`;
  }

  return {
    enqueue({ sealed, source, address }) {
      return sql.begin(async tx => {
        if (!(await spend(tx,'request:all',60,60)).length) return;
        if (!(await spend(tx,'request:source:'+source,6,300)).length) return;
        if (!(await spend(tx,'request:address:'+address,1,120)).length) return;
        await tx`insert into lf401_private.jobs(sealed,expires)
          values (${sealed}, clock_timestamp()+interval '3 minutes')`;
      });
    },
    allowProof(source) {
      return sql.begin(async tx=>Boolean((await spend(tx,'proof:all',120,60)).length &&
        (await spend(tx,'proof:source:'+source,12,60)).length));
    },
    async nextJob() {
      const [row] = await sql`delete from lf401_private.jobs where id=(
        select id from lf401_private.jobs where expires>clock_timestamp() order by id limit 1 for update skip locked
      ) returning sealed`;
      return row?.sealed;
    },
    async staff(email, id = null) {
      const [row] = await sql`select lf401_private.active_staff(${email},${id},false) as id`;
      return row?.id;
    },
    guardedChange({ email, id }, change) {
      return sql.begin(async tx => {
        await tx`set local lock_timeout='1250ms'`;
        await tx`set local idle_in_transaction_session_timeout='14s'`;
        await tx`select pg_advisory_xact_lock(hashtextextended('lf401-recovery:'||${id}::text,0))`;
        const [row] = await tx`select lf401_private.active_staff(${email},${id},true) as id`;
        return row?.id === id && await change();
      });
    },
    put({ digest, kind, origin, sealed, seconds }) {
      return sql`insert into lf401_private.proofs(digest,kind,origin,sealed,expires)
        values (${digest},${kind},${origin},${sealed},clock_timestamp()+make_interval(secs=>${seconds}))`;
    },
    async consume({ digest, kind, origin }) {
      const [row] = await sql`delete from lf401_private.proofs
        where digest=${digest} and kind=${kind} and origin=${origin} and expires>clock_timestamp()
        returning sealed`;
      return row?.sealed;
    },
    prune() {
      return sql.begin(async tx => {
        await tx`delete from lf401_private.budgets where expires<=clock_timestamp()`;
        await tx`delete from lf401_private.jobs where expires<=clock_timestamp()`;
        return await tx`delete from lf401_private.proofs where digest in (
          select digest from lf401_private.proofs where expires<=clock_timestamp()
          order by expires limit 32 for update skip locked
        ) returning digest,kind,origin,sealed`;
      });
    }
  };
}
