<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library;

use Padosoft\OpenApi\Client\Connection;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\BooksApi;

final readonly class LibraryClient
{
    public BooksApi $books;

    public function __construct(Connection $connection)
    {
        $this->books = new BooksApi($connection);
    }
}
