-- Run as owner on disposable migrated PostgreSQL after db:rls.
BEGIN;
DO $$
DECLARE
 p uuid := gen_random_uuid();
 q uuid := gen_random_uuid();
 u uuid := gen_random_uuid();
 v uuid := gen_random_uuid();
 w uuid := gen_random_uuid();
 t uuid := gen_random_uuid();
 other_thread uuid := gen_random_uuid();
 e uuid := gen_random_uuid();
 other_event uuid := gen_random_uuid();
 a uuid := gen_random_uuid();
 b uuid := gen_random_uuid();
 attachment uuid := gen_random_uuid();
 key uuid := gen_random_uuid();
 n integer;
 tbl text;
BEGIN
 INSERT INTO practices(id,name) VALUES(p,'Synthetic A'),(q,'Synthetic B');
 INSERT INTO users(id,email,password_hash,name,role,practice_id)
 SELECT x, x::text || '@example.invalid','unused','Synthetic','admin',case when x=w then q else p end
 FROM unnest(array[u,v,w]) x;
 SET LOCAL ROLE openpims_app;
 PERFORM set_config('app.current_practice_id',p::text,true), set_config('app.assistant_actor_id',u::text,true);
 INSERT INTO assistant_threads(id,practice_id,created_by,language) VALUES(t,p,u,'uk'),(other_thread,p,u,'uk');
 INSERT INTO assistant_events(id,practice_id,thread_id,sequence,event_type,actor_type)
 VALUES(e,p,t,1,'message.received','provider'),(other_event,p,other_thread,1,'message.received','system');
 BEGIN
   INSERT INTO assistant_events(practice_id,thread_id,sequence,event_type,actor_type) VALUES(p,t,1,'message.received','system');
   RAISE EXCEPTION 'Duplicate sequence';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 INSERT INTO assistant_tasks(id,practice_id,thread_id,created_by,origin_event_id,kind,title,status)
 VALUES(a,p,t,u,e,'document.attach','First','ready'),(b,p,t,u,e,'document.attach','Second','ready');
 BEGIN
   UPDATE assistant_tasks SET origin_event_id=other_event WHERE id=a;
   RAISE EXCEPTION 'Cross-thread binding';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 BEGIN
   UPDATE assistant_tasks SET approved_by=w,approved_at=now(),approved_revision=1 WHERE id=a;
   RAISE EXCEPTION 'Cross-practice approval';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 UPDATE assistant_tasks SET revision=2 WHERE id=a AND revision=1;
 UPDATE assistant_tasks SET title='stale' WHERE id=a AND revision=1;
 IF FOUND THEN RAISE EXCEPTION 'Stale second tab'; END IF;
 BEGIN
   UPDATE assistant_tasks SET approved_by=u,approved_at=now(),approved_revision=1 WHERE id=a;
   RAISE EXCEPTION 'Stale approval';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO assistant_task_dependencies(practice_id,thread_id,task_id,depends_on_task_id,dependency_type)
 VALUES(p,t,b,a,'required');
 BEGIN
   INSERT INTO assistant_task_dependencies(practice_id,thread_id,task_id,depends_on_task_id,dependency_type)
   VALUES(p,t,b,a,'required');
   RAISE EXCEPTION 'Duplicate ordering edge';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
   INSERT INTO assistant_task_dependencies(practice_id,thread_id,task_id,depends_on_task_id,dependency_type)
   VALUES(p,t,a,b,'required');
   RAISE EXCEPTION 'Cycle';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO assistant_artifacts(id,practice_id,thread_id,event_id,uploaded_by,ordinal,kind,storage_provider,mime_type,size_bytes,checksum_sha256)
 VALUES(attachment,p,t,e,u,1,'pdf','filesystem','application/pdf',32,repeat('a',64));
 INSERT INTO assistant_task_sources(practice_id,thread_id,task_id,task_revision,event_id,artifact_id,source_role,disposition)
 VALUES(p,t,a,2,e,attachment,'primary','attach');
 INSERT INTO assistant_operations(practice_id,thread_id,task_id,task_revision,operation_type,sequence,idempotency_key,executed_by,request_hash)
 VALUES(p,t,a,2,'reserve',1,key,u,repeat('b',64));
 BEGIN
   INSERT INTO assistant_operations(practice_id,thread_id,task_id,task_revision,operation_type,sequence,idempotency_key,executed_by,request_hash)
   VALUES(p,t,b,1,'reserve',2,key,u,repeat('b',64));
   RAISE EXCEPTION 'Duplicate effect';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 FOREACH tbl IN ARRAY ARRAY['assistant_threads','assistant_events','assistant_tasks','assistant_task_dependencies',
   'assistant_artifacts','assistant_task_sources','assistant_operations'] LOOP
   PERFORM set_config('app.current_practice_id',p::text,true), set_config('app.assistant_actor_id',u::text,true);
   EXECUTE format('SELECT count(*) FROM %I',tbl) INTO n;
   IF n=0 THEN RAISE EXCEPTION 'Missing fixture %',tbl; END IF;
   PERFORM set_config('app.assistant_actor_id',v::text,true);
   EXECUTE format('SELECT count(*) FROM %I',tbl) INTO n;
   IF n<>0 THEN RAISE EXCEPTION 'Colleague access %',tbl; END IF;
   PERFORM set_config('app.current_practice_id',q::text,true), set_config('app.assistant_actor_id',u::text,true);
   EXECUTE format('SELECT count(*) FROM %I',tbl) INTO n;
   IF n<>0 THEN RAISE EXCEPTION 'Tenant access %',tbl; END IF;
 END LOOP;
END $$;
ROLLBACK;
