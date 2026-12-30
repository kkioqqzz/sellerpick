-- 판매처에 상품을 올리는 기능을 뺐다. 이미 올린 테무 상품은 '상품 잇기'로 옮겨 주문이 계속 붙게 한다.
insert into product_links (seller_id, platform, market_goods_id, product_id)
  select distinct on (seller_id, temu_goods_id) seller_id, 'temu', temu_goods_id, id from products
  where temu_goods_id is not null and temu_goods_id not like 'TEST-%' order by seller_id, temu_goods_id, updated_at desc
  on conflict do nothing;
alter table products drop constraint products_status_check;
update products set status = case when detail is null then 'draft' else 'generated' end where status not in ('draft', 'generated');
alter table products add constraint products_status_check check (status in ('draft', 'generated'));
-- products 의 temu_goods_id·temu_error·stock 과 store_connections.cost_template_id 는 이제 안 쓰지만 옛 기록이라 지우지 않는다.
