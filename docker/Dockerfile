# Stejné prostředí jako WEDOS (PHP 8.2 + Apache + MySQL ovladač), shodné s ostatními appkami.
FROM php:8.2-apache
RUN docker-php-ext-install mysqli pdo pdo_mysql && a2enmod rewrite headers
# nahrávání vteřin (pár MB) – stejné meze jako na hostingu
RUN printf 'upload_max_filesize=64M\npost_max_size=64M\nmemory_limit=256M\n' > /usr/local/etc/php/conf.d/uploads.ini
WORKDIR /var/www/html
