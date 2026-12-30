-- 네이버는 여러 셀러의 내스토어 앱 키를 받아 쓰는 서비스를 막는다. 저장된 연결을 꺼서 화면·알림에도 남지 않게 한다.
update store_connections set test_mode = true, last_sync_error = null where platform = 'naver';
