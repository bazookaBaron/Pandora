-- 60: infer crawler.company.company_type for companies the crawler left 'unknown'.
-- ~15k companies came in from AutoApply boards with no type, so the jobs board's
-- "Product companies" / "Service" filters matched only the ~500 hand-typed CSV
-- companies. Rule: IT services / consulting / staffing names -> 'service';
-- everything else -> 'product'. Hand-set types (product/startup/service) are
-- never overwritten. A trigger applies the same rule to new companies.

create or replace function crawler.infer_company_type(p_slug text, p_name text)
returns text language sql immutable as $$
  select case
    when lower(coalesce(p_name,'') || ' ' || coalesce(p_slug,'')) ~
      '(consult|services|solutions|staffing|recruit|outsourc|infotech|infosystems|manpower|placement|talent|hiring|jobs|careers|workforce|bpo|\mhr\M|it-services|softtech|technolabs|softwares)'
      then 'service'
    when lower(coalesce(p_slug,'')) ~
      '^(tcs|tata-consultancy|infosys|wipro|hcl|hcltech|tech-mahindra|techmahindra|ltimindtree|lti|mphasis|cognizant|accenture|capgemini|deloitte|ey|pwc|kpmg|genpact|ntt-?data|dxc|hexaware|birlasoft|zensar|persistent|coforge|sonata|mastek|cyient|kpit|tata-elxsi|ust|virtusa|igate|nagarro|globallogic|epam|ust-global|happiest-minds|mindtree|niit|wns|exl|firstsource|movate|quess|teamlease|randstad|adecco|allegis|kforce|insight-global|robert-half|michael-page|ciel|xoriant|synechron|valuelabs|ltts|l-t-technology-services|infogain|cigniti|3i-infotech|datamatics|sasken|quinnox|yash-technologies|zensar-technologies|ascendion|apexon|brillio|sigmoid|tiger-analytics|fractal|mu-sigma|latentview|thoughtworks|publicis-sapient|sapient|globant|endava|luxoft|ciklum|n-ix|softserve|wipfliindia|ibm)$'
      then 'service'
    else 'product'
  end
$$;

create or replace function crawler.company_type_default() returns trigger
language plpgsql as $$
begin
  if new.company_type is null or new.company_type = 'unknown' then
    new.company_type := crawler.infer_company_type(new.slug, new.name);
  end if;
  return new;
end $$;

drop trigger if exists trg_company_type_default on crawler.company;
create trigger trg_company_type_default
  before insert or update of company_type, name on crawler.company
  for each row execute function crawler.company_type_default();

update crawler.company
   set company_type = crawler.infer_company_type(slug, name)
 where company_type is null or company_type = 'unknown';
